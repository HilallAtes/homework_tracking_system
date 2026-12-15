// /api/assignments — ödev okuma/güncelleme/silme, yayınlama ve ek süre (#16).
// Ödev listeleme ve oluşturma uçları /api/courses/:id/assignments altındadır (routes/courses.js).
const express = require('express');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireCourseInstructor, validate } = require('../middleware');
const { formatFile } = require('../files');
const { notify } = require('../notifications/notify');
const {
  formatAssignment,
  formatStudentAssignment,
  STUDENT_ASSIGNMENT_SELECT,
  lateRuleIssues,
  updateAssignmentSchema,
  extensionSchema,
  idParamSchema,
  validationError,
  assertFuture,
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
    const { rows: [row] } = await pool.query('SELECT * FROM assignments WHERE id = $1', [base.id]);
    return res.status(200).json({ assignment: formatAssignment(row) });
  }

  if (req.user.role !== 'student') throw new AppError(403, 'FORBIDDEN', 'Bu ödeve erişim yetkiniz yok');
  const { rowCount } = await pool.query(
    'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
    [base.course_id, req.user.id],
  );
  if (rowCount === 0) throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
  // Öğrenci taslak ödevi göremez
  if (!base.is_published) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');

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
    // Geç teslim kuralları mevcut + yeni değerlerle birlikte denetlenir
    const issues = lateRuleIssues({
      latePolicy: changes.latePolicy ?? current.late_policy,
      lateWindowHours: changes.lateWindowHours ?? current.late_window_hours,
      latePenaltyPercent: changes.latePenaltyPercent ?? current.late_penalty_percent,
    });
    if (issues.length > 0) throw validationError(issues);

    const keys = Object.keys(changes).filter((k) => COLUMNS[k]);
    if (keys.length === 0) return res.status(200).json({ assignment: formatAssignment(current) });

    const sets = keys.map((k, i) => `${COLUMNS[k]} = $${i + 2}`);
    const { rows: [row] } = await pool.query(
      `UPDATE assignments SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      [current.id, ...keys.map((k) => changes[k])],
    );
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
    const client = await pool.connect();
    let row;
    let studentIds;
    try {
      await client.query('BEGIN');
      ({ rows: [row] } = await client.query('SELECT * FROM assignments WHERE id = $1 FOR UPDATE', [req.assignment.id]));
      if (row.is_published) throw new AppError(409, 'ALREADY_PUBLISHED', 'Ödev zaten yayında');
      assertFuture(row.due_at, 'dueAt');
      ({ rows: [row] } = await client.query(
        'UPDATE assignments SET is_published = TRUE, published_at = now() WHERE id = $1 RETURNING *',
        [row.id],
      ));
      ({ rows: studentIds } = await client.query(
        'SELECT student_id FROM enrollments WHERE course_id = $1',
        [row.course_id],
      ));
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Bildirim commit'ten sonra gider; hata fırlatmaz
    await notify(studentIds.map((r) => r.student_id), 'assignment_published', `Yeni ödev: ${row.title}`, row.id);
    res.status(200).json({ assignment: formatAssignment(row) });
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

    const { rowCount } = await pool.query(
      'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
      [assignment.course_id, studentId],
    );
    if (rowCount === 0) {
      throw validationError([{ path: 'studentId', message: 'Öğrenci bu derse kayıtlı değil' }]);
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

module.exports = router;
