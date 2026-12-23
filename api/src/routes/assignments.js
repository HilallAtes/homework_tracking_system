// /api/assignments — ödev okuma/güncelleme/silme, yayınlama ve ek süre (#16).
// Ödev listeleme ve oluşturma uçları /api/courses/:id/assignments altındadır (routes/courses.js).
const express = require('express');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { z } = require('zod');
const { authenticate, requireCourseInstructor, requireEnrollment, validate } = require('../middleware');
const { formatGrade, returnGrades, notifyGradePosted } = require('../services/grades');
const { formatFile, getFileStore } = require('../files');
const { publishAssignment } = require('../services/publish');
const { notify } = require('../notifications/notify');
const { assertTopicInCourse } = require('../services/materials');
const { cents, loadRubricScores, withRubricScores } = require('../services/rubrics');
const { loadGroups, ungroupedStudents } = require('../services/groups');
const {
  formatAssignment,
  formatStudentAssignment,
  STUDENT_ASSIGNMENT_SELECT,
  lateRuleIssues,
  updateAssignmentSchema,
  extensionSchema,
  idParamSchema,
  duplicateAssignmentSchema,
  validationError,
  assertFuture,
  assertSchedule,
  withAssignees,
  visibleStudentIds,
  setAssignees,
} = require('../services/assignments');

const router = express.Router();

// API alanı → kolon (PATCH için)
const COLUMNS = {
  title: 'title',
  description: 'description',
  dueAt: 'due_at',
  weight: 'weight',
  maxPoints: 'max_points',
  allowedExtensions: 'allowed_extensions',
  maxFileSizeBytes: 'max_file_size_bytes',
  latePolicy: 'late_policy',
  lateWindowHours: 'late_window_hours',
  latePenaltyPercent: 'late_penalty_percent',
  missingCountsAsZero: 'missing_counts_as_zero',
  scheduledPublishAt: 'scheduled_publish_at',
  kind: 'kind',
  isGroup: 'is_group',
  topicId: 'topic_id',
};

router.get('/:id', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const { rows: [base] } = await pool.query(
    `SELECT a.id, a.is_published, c.instructor_id, c.id AS course_id
       FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.id = $1`,
    [req.params.id],
  );
  if (!base) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');

  if (req.user.role === 'instructor') {
    if (base.instructor_id !== req.user.id) throw new AppError(403, 'FORBIDDEN', 'Bu ödevin eğitmeni değilsiniz');
    const { rows } = await pool.query('SELECT * FROM assignments WHERE id = $1', [base.id]);
    const [row] = await withAssignees(pool, rows);
    return res.status(200).json({ assignment: formatAssignment(row) });
  }

  if (req.user.role !== 'student') throw new AppError(403, 'FORBIDDEN', 'Bu ödeve erişim yetkiniz yok');
  const { rowCount } = await pool.query(
    'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
    [base.course_id, req.user.id],
  );
  if (rowCount === 0) throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
  // Öğrenci taslak ödevi ve kendisine atanmamış ödevi göremez
  if (!base.is_published) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');
  const { rows: [assigned] } = await pool.query('SELECT is_assigned_to($1, $2) AS ok', [base.id, req.user.id]);
  if (!assigned.ok) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');

  const { rows: [row] } = await pool.query(`${STUDENT_ASSIGNMENT_SELECT} WHERE a.id = $1`, [base.id, req.user.id]);
  const { rows: files } = await pool.query(
    'SELECT id, original_name, size_bytes FROM assignment_files WHERE assignment_id = $1 ORDER BY id',
    [base.id],
  );
  res.status(200).json({ assignment: { ...formatStudentAssignment(row), files: files.map(formatFile) } });
});

router.patch(
  '/:id',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema, body: updateAssignmentSchema }),
  async (req, res) => {
    const current = req.assignment;
    const changes = req.body;

    if (changes.dueAt) assertFuture(changes.dueAt, 'dueAt');
    // Zamanlanmış yayın: yeni değer gönderildiyse tüm kurallar, yalnızca teslim tarihi
    // değiştiyse mevcut yayın zamanının yeni teslim tarihinden önce kalması denetlenir.
    if (changes.scheduledPublishAt) {
      assertSchedule({
        scheduledPublishAt: changes.scheduledPublishAt,
        dueAt: changes.dueAt ?? current.due_at,
        isPublished: current.is_published,
      });
    } else if (changes.dueAt && changes.scheduledPublishAt === undefined && current.scheduled_publish_at
      && current.scheduled_publish_at >= changes.dueAt) {
      throw validationError([{ path: 'dueAt', message: 'Teslim tarihi zamanlanmış yayın zamanından sonra olmalı' }]);
    }
    // Geç teslim kuralları mevcut + yeni değerlerle birlikte denetlenir
    const issues = lateRuleIssues({
      latePolicy: changes.latePolicy ?? current.late_policy,
      lateWindowHours: changes.lateWindowHours ?? current.late_window_hours,
      latePenaltyPercent: changes.latePenaltyPercent ?? current.late_penalty_percent,
    });
    if (issues.length > 0) throw validationError(issues);
    if (changes.topicId !== undefined) await assertTopicInCourse(pool, changes.topicId, current.course_id);

    // Quiz bireysel yapılır; grup ödevi olamaz
    if ((changes.kind ?? current.kind) === 'quiz' && (changes.isGroup ?? current.is_group)) {
      throw validationError([{ path: 'isGroup', message: 'Quiz grup ödevi olamaz' }]);
    }
    // Akran değerlendirmesi açık ödev grup ödevine ya da quize dönüştürülemez
    if ((changes.isGroup && !current.is_group) || (changes.kind === 'quiz' && current.kind !== 'quiz')) {
      const { rowCount } = await pool.query('SELECT 1 FROM peer_review_settings WHERE assignment_id = $1', [current.id]);
      if (rowCount > 0) {
        throw new AppError(409, 'PEER_REVIEW_ENABLED', 'Akran değerlendirmesi açık ödev grup ödevi ya da quiz yapılamaz');
      }
    }
    // Tür (dosya/quiz) yalnızca taslakta ve teslim yokken değişir
    if (changes.kind !== undefined && changes.kind !== current.kind) {
      if (current.is_published) throw new AppError(409, 'ALREADY_PUBLISHED', 'Yayındaki ödevin türü değiştirilemez');
      const { rowCount } = await pool.query('SELECT 1 FROM submissions WHERE assignment_id = $1 LIMIT 1', [current.id]);
      if (rowCount > 0) throw new AppError(409, 'HAS_SUBMISSIONS', 'Teslim alınmış ödevin türü değiştirilemez');
    }
    // Yayındaki quizde azami puan soru puanlarının toplamına eşit kalmalı
    if (current.kind === 'quiz' && current.is_published && changes.maxPoints !== undefined
      && changes.maxPoints !== current.max_points) {
      const { rows: [qp] } = await pool.query(
        'SELECT COUNT(*)::int AS n, COALESCE(SUM(points), 0) AS total FROM quiz_questions WHERE assignment_id = $1',
        [current.id],
      );
      if (qp.n > 0 && cents(qp.total) !== cents(changes.maxPoints)) {
        throw validationError([{
          path: 'maxPoints',
          message: `Yayındaki quizde azami puan soru puanlarının toplamına (${Number(qp.total)}) eşit olmalı`,
        }]);
      }
    }
    // Rubrik varsa azami puan, ölçüt puanlarının toplamından farklı olamaz
    if (changes.maxPoints !== undefined && changes.maxPoints !== current.max_points) {
      const { rows: [r] } = await pool.query(
        'SELECT COUNT(*)::int AS n, COALESCE(SUM(max_points), 0) AS total FROM rubric_criteria WHERE assignment_id = $1',
        [current.id],
      );
      if (r.n > 0 && cents(r.total) !== cents(changes.maxPoints)) {
        throw validationError([{
          path: 'maxPoints',
          message: `Ödevin rubriği var; azami puan ölçüt puanlarının toplamına (${Number(r.total)}) eşit olmalı`,
        }]);
      }
    }

    // Grup ayarı teslim alınmış ödevde değiştirilemez (teslimlerin sahibi değişirdi)
    const groupChanged = changes.isGroup !== undefined && changes.isGroup !== current.is_group;
    if (groupChanged) {
      const { rowCount } = await pool.query('SELECT 1 FROM submissions WHERE assignment_id = $1 LIMIT 1', [current.id]);
      if (rowCount > 0) throw new AppError(409, 'HAS_SUBMISSIONS', 'Teslim alınmış ödevin grup ayarı değiştirilemez');
    }

    const keys = Object.keys(changes).filter((k) => COLUMNS[k]);
    const assigneesChanged = changes.assigneeIds !== undefined;
    if (keys.length === 0 && !assigneesChanged) {
      const [row] = await withAssignees(pool, [current]);
      return res.status(200).json({ assignment: formatAssignment(row) });
    }

    const client = await pool.connect();
    let row = current;
    let newlyVisible = [];
    try {
      await client.query('BEGIN');
      if (keys.length > 0) {
        const sets = keys.map((k, i) => `${COLUMNS[k]} = $${i + 2}`);
        // Yayın zamanı veriliyorsa ödev bu arada (ör. zamanlanmış işle) yayınlanmış olabilir
        const draftOnly = changes.scheduledPublishAt ? ' AND is_published = FALSE' : '';
        ({ rows: [row] } = await client.query(
          `UPDATE assignments SET ${sets.join(', ')} WHERE id = $1${draftOnly} RETURNING *`,
          [current.id, ...keys.map((k) => changes[k])],
        ));
        if (!row) throw new AppError(409, 'ALREADY_PUBLISHED', 'Yayındaki ödeve yayın zamanı verilemez');
      }
      // Grup ödevi kapatılırsa gruplar da silinir
      if (groupChanged && !changes.isGroup) {
        await client.query('DELETE FROM assignment_groups WHERE assignment_id = $1', [current.id]);
      }
      if (assigneesChanged) {
        const before = new Set(await visibleStudentIds(client, current.id, current.course_id));
        await setAssignees(client, current.id, current.course_id, changes.assigneeIds);
        const after = await visibleStudentIds(client, current.id, current.course_id);
        newlyVisible = after.filter((id) => !before.has(id));
      }
      [row] = await withAssignees(client, [row]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    // Yayındaki ödeve sonradan eklenen öğrenciler de "Yeni ödev" bildirimi alır
    if (row.is_published && newlyVisible.length > 0) {
      await notify(newlyVisible, 'assignment_published', `Yeni ödev: ${row.title}`, row.id);
    }
    res.status(200).json({ assignment: formatAssignment(row) });
  },
);

router.delete(
  '/:id',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const hasSubmissions = () => new AppError(409, 'HAS_SUBMISSIONS', 'Teslim alınmış ödev silinemez');
    const { rowCount } = await pool.query('SELECT 1 FROM submissions WHERE assignment_id = $1 LIMIT 1', [req.assignment.id]);
    if (rowCount > 0) throw hasSubmissions();
    try {
      await pool.query('DELETE FROM assignments WHERE id = $1', [req.assignment.id]);
    } catch (err) {
      // Sayım ile silme arasında teslim gelirse FK (ON DELETE RESTRICT) yakalar
      if (err && err.code === '23503') throw hasSubmissions();
      throw err;
    }
    res.status(204).end();
  },
);

router.post(
  '/:id/publish',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    // Kurallar ve bildirim zamanlanmış yayın işiyle ortaktır (services/publish.js)
    const [row] = await withAssignees(pool, [await publishAssignment(req.assignment.id)]);
    res.status(200).json({ assignment: formatAssignment(row) });
  },
);

// Ödevi kopyala: ayarlar ve yönerge dosyaları yeni bir taslak ödeve kopyalanır.
// Rubrik, quiz soruları/ayarları ve grup ödevi ayarı da kopyalanır; aynı derse kopyalanırsa atanan öğrenciler de.
// Teslimler, notlar, ek süreler, gruplar ve zamanlanmış yayın kopyalanmaz.
router.post(
  '/:id/duplicate',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema, body: duplicateAssignmentSchema }),
  async (req, res) => {
    const source = req.assignment;
    const body = req.body ?? {};
    const courseId = body.courseId ?? source.course_id;

    if (courseId !== source.course_id) {
      const { rows: [course] } = await pool.query('SELECT id, instructor_id FROM courses WHERE id = $1', [courseId]);
      if (!course) throw new AppError(404, 'NOT_FOUND', 'Hedef ders bulunamadı');
      if (course.instructor_id !== req.user.id) throw new AppError(403, 'FORBIDDEN', 'Hedef dersin eğitmeni değilsiniz');
    }

    const dueAt = body.dueAt ?? source.due_at;
    assertFuture(dueAt, 'dueAt');
    const title = body.title ?? source.title;

    const { rows: sourceFiles } = await pool.query(
      'SELECT * FROM assignment_files WHERE assignment_id = $1 ORDER BY id',
      [source.id],
    );

    // Dosyalar önce diske kopyalanır; veritabanı yazımı başarısız olursa kopyalar silinir
    const store = getFileStore();
    const copied = [];
    const removeCopies = () => Promise.all(copied.map((name) => store.remove('assignments', name).catch(() => {})));
    try {
      for (const f of sourceFiles) copied.push(await store.copy('assignments', f.stored_name));
    } catch (err) {
      await removeCopies();
      if (err.code === 'ENOENT') {
        throw new AppError(409, 'FILE_MISSING', 'Kaynak ödevin yönerge dosyalarından biri depoda bulunamadı');
      }
      throw err;
    }

    const client = await pool.connect();
    let row;
    const files = [];
    try {
      await client.query('BEGIN');
      ({ rows: [row] } = await client.query(
        `INSERT INTO assignments (
           course_id, title, description, due_at, weight, max_points, allowed_extensions,
           max_file_size_bytes, late_policy, late_window_hours, late_penalty_percent, missing_counts_as_zero,
           is_group, kind
         )
         SELECT $2, $3, description, $4, weight, max_points, allowed_extensions,
                max_file_size_bytes, late_policy, late_window_hours, late_penalty_percent, missing_counts_as_zero,
                is_group, kind
           FROM assignments WHERE id = $1
         RETURNING *`,
        [source.id, courseId, title, dueAt],
      ));
      for (const [i, f] of sourceFiles.entries()) {
        const { rows: [file] } = await client.query(
          `INSERT INTO assignment_files
             (assignment_id, uploaded_by, stored_name, original_name, ext, size_bytes, checksum_sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [row.id, req.user.id, copied[i], f.original_name, f.ext, f.size_bytes, f.checksum_sha256],
        );
        files.push(file);
      }
      // Rubrik de kopyalanır (ölçütler ve düzeyler; puanlar kopyalanmaz)
      await client.query(
        `INSERT INTO rubric_criteria (assignment_id, position, title, description, max_points, levels)
         SELECT $2, position, title, description, max_points, levels
           FROM rubric_criteria WHERE assignment_id = $1`,
        [source.id, row.id],
      );
      // Quiz soruları ve ayarları (denemeler kopyalanmaz)
      await client.query(
        `INSERT INTO quiz_questions (assignment_id, position, type, prompt, options, correct, points)
         SELECT $2, position, type, prompt, options, correct, points
           FROM quiz_questions WHERE assignment_id = $1`,
        [source.id, row.id],
      );
      await client.query(
        `INSERT INTO quiz_settings
           (assignment_id, time_limit_minutes, max_attempts, shuffle_questions, show_correct_answers, auto_return)
         SELECT $2, time_limit_minutes, max_attempts, shuffle_questions, show_correct_answers, auto_return
           FROM quiz_settings WHERE assignment_id = $1`,
        [source.id, row.id],
      );
      // Atanan öğrenciler yalnızca aynı derse kopyalanırken aktarılır (başka dersin öğrencileri farklıdır)
      if (courseId === source.course_id) {
        await client.query(
          `INSERT INTO assignment_assignees (assignment_id, student_id)
           SELECT $2, student_id FROM assignment_assignees WHERE assignment_id = $1`,
          [source.id, row.id],
        );
      }
      [row] = await withAssignees(client, [row]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      await removeCopies();
      throw err;
    } finally {
      client.release();
    }

    res.status(201).json({ assignment: formatAssignment(row), files: files.map(formatFile) });
  },
);

router.post(
  '/:id/extensions',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema, body: extensionSchema }),
  async (req, res) => {
    const { studentId, newDueAt } = req.body;
    const assignment = req.assignment;

    if (newDueAt <= assignment.due_at) {
      throw validationError([{ path: 'newDueAt', message: 'Ek süre ödevin teslim tarihinden sonra olmalı' }]);
    }
    assertFuture(newDueAt, 'newDueAt');

    const { rows: [enrolled] } = await pool.query(
      'SELECT is_assigned_to($3, student_id) AS assigned FROM enrollments WHERE course_id = $1 AND student_id = $2',
      [assignment.course_id, studentId, assignment.id],
    );
    if (!enrolled) {
      throw validationError([{ path: 'studentId', message: 'Öğrenci bu derse kayıtlı değil' }]);
    }
    if (!enrolled.assigned) {
      throw validationError([{ path: 'studentId', message: 'Ödev bu öğrenciye atanmamış' }]);
    }

    // xmax = 0: satır yeni eklendi; aksi halde mevcut ek süre güncellendi
    const { rows: [row] } = await pool.query(
      `INSERT INTO extensions (assignment_id, student_id, new_due_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (assignment_id, student_id) DO UPDATE SET new_due_at = EXCLUDED.new_due_at
       RETURNING id, assignment_id, student_id, new_due_at, created_at, (xmax = 0) AS inserted`,
      [assignment.id, studentId, newDueAt],
    );
    res.status(row.inserted ? 201 : 200).json({
      extension: {
        id: row.id,
        assignmentId: row.assignment_id,
        studentId: row.student_id,
        newDueAt: row.new_due_at.toISOString(),
        createdAt: row.created_at.toISOString(),
      },
    });
  },
);

// Teslim listeleri (#21): eğitmen için öğrenci (grup ödevinde grup) başına son sürüm, öğrenci için
// kendi (grup ödevinde grubunun) sürümleri.
const iso = (d) => (d instanceof Date ? d.toISOString() : d);

// Not sütunları grade_* önekiyle gelir; formatGrade'e uygun satıra çevrilir
function gradeFromRow(r) {
  if (r.grade_id == null) return null;
  return formatGrade({
    id: r.grade_id,
    submission_id: r.submission_id,
    points: r.grade_points,
    late_penalty_applied: r.grade_late_penalty_applied,
    graded_by: r.grade_graded_by,
    graded_by_name: r.grade_graded_by_name,
    graded_at: r.grade_graded_at,
    returned_at: r.grade_returned_at,
    updated_at: r.grade_updated_at,
  });
}

function submissionFromRow(r) {
  return {
    id: r.submission_id,
    version: r.version,
    isLate: r.is_late,
    submittedAt: iso(r.submitted_at),
    file: r.file_id == null ? null : { id: r.file_id, originalName: r.original_name, sizeBytes: r.size_bytes },
    // Grup tesliminde dosyayı yükleyen üye
    ...(r.group_id ? { submittedBy: { id: r.submitted_by_id, fullName: r.submitted_by_name } } : {}),
  };
}

const GRADE_COLUMNS = `
  g.id AS grade_id, g.points AS grade_points, g.late_penalty_applied AS grade_late_penalty_applied,
  g.graded_by AS grade_graded_by, gu.full_name AS grade_graded_by_name,
  g.graded_at AS grade_graded_at, g.returned_at AS grade_returned_at, g.updated_at AS grade_updated_at
`;

const submissionsQuerySchema = z.object({
  // draft: notlanmış ama öğrenciye henüz geri verilmemiş
  filter: z.enum(['ungraded', 'draft', 'late', 'all']).default('all'),
});

router.get(
  '/:id/submissions',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema, query: submissionsQuerySchema }),
  async (req, res) => {
    const filter = req.query.filter || 'all';
    if (req.assignment.is_group) return res.status(200).json(await groupSubmissionList(req.assignment, filter));
    const { rows } = await pool.query(
      `SELECT u.id AS student_id, u.full_name, u.email,
              e.new_due_at,
              ex.reason AS excusal_reason, ex.created_at AS excused_at,
              s.id AS submission_id, s.version, s.is_late, s.submitted_at,
              f.id AS file_id, f.original_name, f.size_bytes,
              ${GRADE_COLUMNS}
         FROM enrollments en
         JOIN users u ON u.id = en.student_id
         LEFT JOIN extensions e ON e.assignment_id = $1 AND e.student_id = u.id
         LEFT JOIN assignment_excusals ex ON ex.assignment_id = $1 AND ex.student_id = u.id
         LEFT JOIN LATERAL (
           SELECT * FROM submissions
            WHERE assignment_id = $1 AND student_id = u.id
            ORDER BY version DESC LIMIT 1
         ) s ON TRUE
         LEFT JOIN submission_files f ON f.submission_id = s.id
         LEFT JOIN grades g ON g.submission_id = s.id
         LEFT JOIN users gu ON gu.id = g.graded_by
        WHERE en.course_id = $2 AND is_assigned_to($1, en.student_id)
        ORDER BY u.full_name, u.id`,
      [req.assignment.id, req.assignment.course_id],
    );

    const scores = await loadRubricScores(rows.map((r) => r.grade_id));
    const items = rows.map((r) => ({
      student: { id: r.student_id, fullName: r.full_name, email: r.email },
      status: r.submission_id == null ? 'missing' : r.is_late ? 'late' : 'submitted',
      extension: r.new_due_at ? { newDueAt: iso(r.new_due_at) } : null,
      // Muaf tutulan öğrenci: ödev ortalamasına girmez
      excused: r.excused_at != null,
      excusal: r.excused_at == null ? null : { reason: r.excusal_reason, createdAt: iso(r.excused_at) },
      latestSubmission: r.submission_id == null ? null : submissionFromRow(r),
      grade: withRubricScores(gradeFromRow(r), scores),
    }));
    res.status(200).json({ items: applyListFilter(items, filter) });
  },
);

function applyListFilter(items, filter) {
  if (filter === 'ungraded') return items.filter((i) => i.latestSubmission && !i.grade);
  if (filter === 'draft') return items.filter((i) => i.grade && !i.grade.returnedAt);
  if (filter === 'late') return items.filter((i) => i.status === 'late');
  return items;
}

// Grup ödevinin teslim listesi: grup başına bir satır (student: null, group: üyeleriyle).
// Ek süre grubun ortak ek süresidir (üyelere verilenlerin en geç olanı). Grupsuz öğrenciler
// ayrıca ungroupedStudents'ta döner (teslim yapamazlar).
async function groupSubmissionList(assignment, filter) {
  const { rows } = await pool.query(
    `SELECT gr.id AS row_group_id,
            (SELECT MAX(x.new_due_at) FROM extensions x
               JOIN assignment_group_members m ON m.student_id = x.student_id AND m.group_id = gr.id
              WHERE x.assignment_id = $1) AS new_due_at,
            s.id AS submission_id, s.version, s.is_late, s.submitted_at, s.group_id,
            s.student_id AS submitted_by_id, su.full_name AS submitted_by_name,
            f.id AS file_id, f.original_name, f.size_bytes,
            ${GRADE_COLUMNS}
       FROM assignment_groups gr
       LEFT JOIN LATERAL (
         SELECT * FROM submissions WHERE group_id = gr.id ORDER BY version DESC LIMIT 1
       ) s ON TRUE
       LEFT JOIN users su ON su.id = s.student_id
       LEFT JOIN submission_files f ON f.submission_id = s.id
       LEFT JOIN grades g ON g.submission_id = s.id
       LEFT JOIN users gu ON gu.id = g.graded_by
      WHERE gr.assignment_id = $1`,
    [assignment.id],
  );
  const groups = await loadGroups(pool, assignment.id);
  // Muafiyet öğrenci başınadır: grup satırında her üyenin excused bayrağı döner
  const { rows: excusedRows } = await pool.query(
    'SELECT student_id FROM assignment_excusals WHERE assignment_id = $1',
    [assignment.id],
  );
  const excusedIds = new Set(excusedRows.map((x) => x.student_id));
  const byId = new Map(rows.map((r) => [r.row_group_id, r]));
  const scores = await loadRubricScores(rows.map((r) => r.grade_id));
  const items = groups.map((g) => {
    const r = byId.get(g.id);
    return {
      student: null,
      group: { id: g.id, name: g.name, members: g.members.map((m) => ({ ...m, excused: excusedIds.has(m.id) })) },
      status: r.submission_id == null ? 'missing' : r.is_late ? 'late' : 'submitted',
      extension: r.new_due_at ? { newDueAt: iso(r.new_due_at) } : null,
      latestSubmission: r.submission_id == null ? null : submissionFromRow(r),
      grade: withRubricScores(gradeFromRow(r), scores),
    };
  });
  const ungrouped = (await ungroupedStudents(pool, assignment)).map((s) => ({ ...s, excused: excusedIds.has(s.id) }));
  return { items: applyListFilter(items, filter), ungroupedStudents: ungrouped };
}

const returnGradesSchema = z.object({
  submissionIds: z.array(
    z.number({ message: 'Teslim kimliği sayı olmalı' }).int('Teslim kimliği tam sayı olmalı').positive('Teslim kimliği pozitif olmalı'),
    { message: 'submissionIds dizi olmalı' },
  ).max(1000, 'En fazla 1000 teslim seçilebilir').optional(),
}).optional();

// Notları toplu geri ver: ödevdeki tüm taslak notlar (ya da yalnızca submissionIds) öğrencilere
// açılır ve her öğrenciye grade_posted bildirimi gider. Taslak olmayan/başka ödevin teslimleri atlanır.
router.post(
  '/:id/return-grades',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema, body: returnGradesSchema }),
  async (req, res) => {
    const submissionIds = req.body?.submissionIds ?? null;
    const returned = await returnGrades(pool, {
      assignmentId: req.assignment.id, submissionIds, userId: req.user.id,
    });
    await notifyGradePosted(returned);
    res.status(200).json({
      returnedCount: returned.length,
      submissionIds: returned.map((r) => r.submissionId),
    });
  },
);

router.get(
  '/:id/my-submissions',
  authenticate,
  requireEnrollment('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const { rows } = await pool.query(
      `SELECT s.id AS submission_id, s.version, s.is_late, s.submitted_at, s.group_id,
              s.student_id AS submitted_by_id, su.full_name AS submitted_by_name,
              f.id AS file_id, f.original_name, f.size_bytes,
              ${GRADE_COLUMNS}
         FROM submissions s
         JOIN users su ON su.id = s.student_id
         LEFT JOIN submission_files f ON f.submission_id = s.id
         -- Taslak (geri verilmemiş) not öğrenciye hiç gösterilmez; varlığı da sızdırılmaz
         LEFT JOIN grades g ON g.submission_id = s.id AND g.returned_at IS NOT NULL
         LEFT JOIN users gu ON gu.id = g.graded_by
        -- Grup ödevinde grubun tüm teslimleri (hangi üye yüklemiş olursa olsun)
        WHERE s.assignment_id = $1 AND is_submission_of(s.student_id, s.group_id, $2)
        ORDER BY s.version DESC`,
      [req.assignment.id, req.user.id],
    );
    const scores = await loadRubricScores(rows.map((r) => r.grade_id));
    res.status(200).json({
      items: rows.map((r) => ({ ...submissionFromRow(r), grade: withRubricScores(gradeFromRow(r), scores) })),
    });
  },
);

module.exports = router;
