// Akran değerlendirmesi (Canvas "Peer reviews" / Moodle "Workshop").
//   /api/assignments/:id/peer-review/...  — ayarlar, dağıtım, öğrenci görevleri, alınan değerlendirmeler, eğitmen özeti
//   /api/peer-reviews/:id                  — öğrencinin değerlendirmesini göndermesi/güncellemesi
// Biçimlendiricidir: akran puanları nota ve ortalamaya girmez.
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const {
  authenticate, requireCourseInstructor, requireEnrollment, validate,
} = require('../middleware');
const { idParamSchema, validationError } = require('../services/assignments');
const {
  settingsBodySchema, reviewBodySchema, formatSettings, isEligible, assertEligible,
  loadSettings, loadCriteria, distribute, ensureDistributed,
} = require('../services/peerReview');
const { evaluateCourseBadges } = require('../services/badges');

const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const num = (v) => (v == null ? null : Number(v));

// Değerlendirme modu: rubrik seçildiyse ve ödevin rubriği varsa 'rubric', yoksa 'score' (1–5)
async function modeOf(assignmentId, settings) {
  const criteria = settings?.use_rubric ? await loadCriteria(assignmentId) : [];
  return { mode: criteria.length > 0 ? 'rubric' : 'score', criteria };
}

const REVIEW_SELECT = `
  SELECT pr.*, s.version AS submission_version, s.submitted_at AS submission_submitted_at,
         s.student_id AS author_id, au.full_name AS author_name,
         rv.full_name AS reviewer_name,
         f.id AS file_id, f.original_name AS file_name, f.size_bytes AS file_size
    FROM peer_review_assignments pr
    JOIN submissions s ON s.id = pr.submission_id
    JOIN users au ON au.id = s.student_id
    JOIN users rv ON rv.id = pr.reviewer_id
    LEFT JOIN submission_files f ON f.submission_id = s.id
`;

function reviewFields(r) {
  return {
    id: r.id,
    submittedAt: iso(r.submitted_at),
    score: num(r.score),
    comment: r.comment,
    rubricScores: r.rubric_scores || null,
  };
}

function submissionOf(r) {
  return {
    id: r.submission_id,
    version: r.submission_version,
    submittedAt: iso(r.submission_submitted_at),
    file: r.file_id ? { id: r.file_id, originalName: r.file_name, sizeBytes: r.file_size } : null,
  };
}

/* ---------- /api/assignments/:id/peer-review ---------- */

const assignmentRouter = express.Router();

// Eğitmen: ayarlar (yoksa settings: null) ve uygunluk bilgisi
assignmentRouter.get(
  '/:id/peer-review/settings',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const settings = await loadSettings(req.assignment.id);
    const criteria = await loadCriteria(req.assignment.id);
    res.status(200).json({
      eligible: isEligible(req.assignment),
      hasRubric: criteria.length > 0,
      settings: formatSettings(settings),
    });
  },
);

// Eğitmen: akran değerlendirmesini aç/güncelle. 201 yeni, 200 güncelleme.
assignmentRouter.put(
  '/:id/peer-review/settings',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema, body: settingsBodySchema }),
  async (req, res) => {
    const a = req.assignment;
    assertEligible(a);
    const body = req.body;
    if (body.reviewDueAt <= new Date(a.due_at)) {
      throw validationError([{ path: 'reviewDueAt', message: 'Değerlendirme son tarihi teslim tarihinden sonra olmalı' }]);
    }
    if (body.useRubric && (await loadCriteria(a.id)).length === 0) {
      throw validationError([{ path: 'useRubric', message: 'Ödevin rubriği yok; önce rubrik oluşturun' }]);
    }
    const current = await loadSettings(a.id);
    if (current && current.use_rubric !== body.useRubric) {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM peer_review_assignments WHERE assignment_id = $1 AND submitted_at IS NOT NULL LIMIT 1',
        [a.id],
      );
      if (rowCount > 0) {
        throw new AppError(409, 'REVIEWS_STARTED', 'Gönderilmiş değerlendirme varken değerlendirme biçimi değiştirilemez');
      }
    }
    const { rows: [row] } = await pool.query(
      `INSERT INTO peer_review_settings (assignment_id, reviews_per_student, anonymous, review_due_at, use_rubric)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (assignment_id) DO UPDATE
         SET reviews_per_student = EXCLUDED.reviews_per_student, anonymous = EXCLUDED.anonymous,
             review_due_at = EXCLUDED.review_due_at, use_rubric = EXCLUDED.use_rubric
       RETURNING *, (xmax = 0) AS inserted`,
      [a.id, body.reviewsPerStudent, body.anonymous, body.reviewDueAt, body.useRubric],
    );
    res.status(row.inserted ? 201 : 200).json({ settings: formatSettings(row) });
  },
);

// Eğitmen: akran değerlendirmesini kapatır; tüm görevler ve değerlendirmeler silinir
assignmentRouter.delete(
  '/:id/peer-review/settings',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const client = await pool.connect();
    let rowCount;
    try {
      await client.query('BEGIN');
      ({ rowCount } = await client.query('DELETE FROM peer_review_settings WHERE assignment_id = $1', [req.assignment.id]));
      await client.query('DELETE FROM peer_review_assignments WHERE assignment_id = $1', [req.assignment.id]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    if (rowCount === 0) throw new AppError(404, 'NOT_FOUND', 'Akran değerlendirmesi etkin değil');
    res.status(204).end();
  },
);

// Eğitmen: elle dağıt ("Dağıt"). Teslim tarihinden önce de çalışır; yeniden çağrılırsa eksikleri tamamlar.
assignmentRouter.post(
  '/:id/peer-review/distribute',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const a = req.assignment;
    assertEligible(a);
    if (!a.is_published) throw new AppError(409, 'NOT_PUBLISHED', 'Taslak ödevde dağıtım yapılamaz');
    if (!(await loadSettings(a.id))) throw new AppError(404, 'NOT_FOUND', 'Akran değerlendirmesi etkin değil');
    const { created } = await distribute(a);
    const settings = await loadSettings(a.id);
    res.status(200).json({ created, settings: formatSettings(settings) });
  },
);

// Öğrenci: kendisine atanan değerlendirme görevleri. Etkin değilse { enabled: false }.
assignmentRouter.get(
  '/:id/peer-review/my-tasks',
  authenticate,
  requireEnrollment('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const a = req.assignment;
    let settings = await loadSettings(a.id);
    if (!settings || !isEligible(a)) return res.status(200).json({ enabled: false, settings: null, items: [] });
    settings = await ensureDistributed(a, settings);
    const { mode, criteria } = await modeOf(a.id, settings);
    const { rows } = await pool.query(
      `${REVIEW_SELECT} WHERE pr.assignment_id = $1 AND pr.reviewer_id = $2 ORDER BY pr.id`,
      [a.id, req.user.id],
    );
    res.status(200).json({
      enabled: true,
      settings: formatSettings(settings),
      mode,
      criteria,
      canReview: new Date() < new Date(settings.review_due_at),
      items: rows.map((r, i) => ({
        ...reviewFields(r),
        // Anonimse değerlendirici de yazarın adını görmez
        author: settings.anonymous ? null : { id: r.author_id, fullName: r.author_name },
        label: settings.anonymous ? `Teslim ${i + 1}` : r.author_name,
        submission: submissionOf(r),
      })),
    });
  },
);

// Öğrenci: kendi teslimlerine gelen (gönderilmiş) değerlendirmeler. Anonimse değerlendirici adı gizlenir.
assignmentRouter.get(
  '/:id/peer-review/received',
  authenticate,
  requireEnrollment('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const a = req.assignment;
    let settings = await loadSettings(a.id);
    if (!settings || !isEligible(a)) return res.status(200).json({ enabled: false, settings: null, items: [] });
    settings = await ensureDistributed(a, settings);
    const { mode, criteria } = await modeOf(a.id, settings);
    const { rows } = await pool.query(
      `${REVIEW_SELECT} WHERE pr.assignment_id = $1 AND s.student_id = $2 ORDER BY pr.submitted_at NULLS LAST, pr.id`,
      [a.id, req.user.id],
    );
    const done = rows.filter((r) => r.submitted_at);
    res.status(200).json({
      enabled: true,
      settings: formatSettings(settings),
      mode,
      criteria,
      pending: rows.length - done.length,
      items: done.map((r, i) => ({
        ...reviewFields(r),
        reviewer: settings.anonymous ? null : { id: r.reviewer_id, fullName: r.reviewer_name },
        label: settings.anonymous ? `Değerlendirici ${i + 1}` : r.reviewer_name,
        submissionVersion: r.submission_version,
      })),
    });
  },
);

// Eğitmen: tüm değerlendirmeler (adlar her zaman görünür) ve tamamlanma istatistikleri
assignmentRouter.get(
  '/:id/peer-review/overview',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const a = req.assignment;
    let settings = await loadSettings(a.id);
    if (!settings) throw new AppError(404, 'NOT_FOUND', 'Akran değerlendirmesi etkin değil');
    settings = await ensureDistributed(a, settings);
    const { mode, criteria } = await modeOf(a.id, settings);
    const { rows } = await pool.query(
      `${REVIEW_SELECT} WHERE pr.assignment_id = $1 ORDER BY rv.full_name, pr.reviewer_id, pr.id`,
      [a.id],
    );

    // Öğrenci başına: verilen (atanan/tamamlanan) ve alınan değerlendirmeler
    const students = new Map();
    const entry = (id, fullName) => {
      if (!students.has(id)) {
        students.set(id, {
          student: { id, fullName }, assigned: 0, completed: 0, received: 0, scores: [],
        });
      }
      return students.get(id);
    };
    for (const r of rows) {
      const rv = entry(r.reviewer_id, r.reviewer_name);
      rv.assigned += 1;
      if (r.submitted_at) rv.completed += 1;
      const au = entry(r.author_id, r.author_name);
      if (r.submitted_at) {
        au.received += 1;
        if (r.score != null) au.scores.push(Number(r.score));
      }
    }
    const studentList = [...students.values()]
      .sort((x, y) => x.student.fullName.localeCompare(y.student.fullName, 'tr') || x.student.id - y.student.id)
      .map(({ scores, ...rest }) => ({
        ...rest,
        averageReceived: scores.length
          ? Math.round((scores.reduce((s, v) => s + v, 0) / scores.length) * 100) / 100
          : null,
      }));

    const completed = rows.filter((r) => r.submitted_at).length;
    res.status(200).json({
      settings: formatSettings(settings),
      mode,
      criteria,
      stats: {
        totalTasks: rows.length,
        completedTasks: completed,
        completionRate: rows.length ? Math.round((completed / rows.length) * 100) : 0,
      },
      students: studentList,
      items: rows.map((r) => ({
        ...reviewFields(r),
        reviewer: { id: r.reviewer_id, fullName: r.reviewer_name },
        author: { id: r.author_id, fullName: r.author_name },
        submission: submissionOf(r),
      })),
    });
  },
);

/* ---------- /api/peer-reviews/:id ---------- */

const peerReviewsRouter = express.Router();

const reviewIdParams = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

// Öğrenci değerlendirmesini gönderir/günceller (değerlendirme son tarihine kadar)
peerReviewsRouter.put(
  '/:id',
  authenticate,
  validate({ params: reviewIdParams, body: reviewBodySchema }),
  async (req, res) => {
    const { rows: [pr] } = await pool.query(
      `SELECT pr.id, pr.reviewer_id, a.id AS assignment_id, a.course_id, a.is_published, a.kind, a.is_group,
              is_assigned_to(a.id, pr.reviewer_id) AS assigned,
              EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = a.course_id AND e.student_id = pr.reviewer_id)
                AS enrolled
         FROM peer_review_assignments pr JOIN assignments a ON a.id = pr.assignment_id
        WHERE pr.id = $1`,
      [req.params.id],
    );
    // Başkasının görevi var olmayan gibi davranır
    if (!pr || req.user.role !== 'student' || pr.reviewer_id !== req.user.id) {
      throw new AppError(404, 'NOT_FOUND', 'Değerlendirme görevi bulunamadı');
    }
    if (!pr.enrolled) throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
    if (!pr.is_published || !pr.assigned) throw new AppError(404, 'NOT_FOUND', 'Değerlendirme görevi bulunamadı');
    const settings = await loadSettings(pr.assignment_id);
    if (!settings || !isEligible(pr)) throw new AppError(404, 'NOT_FOUND', 'Akran değerlendirmesi etkin değil');
    if (new Date() >= new Date(settings.review_due_at)) {
      throw new AppError(409, 'REVIEW_CLOSED', 'Değerlendirme süresi doldu');
    }

    const { mode, criteria } = await modeOf(pr.assignment_id, settings);
    let score;
    let rubricScores = null;
    if (mode === 'rubric') {
      const given = req.body.rubricScores || [];
      const byId = new Map(given.map((s) => [s.criterionId, s]));
      const details = [];
      if (byId.size !== given.length) details.push({ path: 'rubricScores', message: 'Aynı ölçüt birden fazla kez puanlanamaz' });
      for (const s of given) {
        const c = criteria.find((x) => x.id === s.criterionId);
        if (!c) details.push({ path: 'rubricScores', message: 'Ölçüt bu ödevin rubriğinde yok' });
        else if (s.points > c.maxPoints) {
          details.push({ path: 'rubricScores', message: `"${c.title}" için puan en fazla ${c.maxPoints} olabilir` });
        }
      }
      if (criteria.some((c) => !byId.has(c.id))) {
        details.push({ path: 'rubricScores', message: 'Her ölçüt için puan verilmeli' });
      }
      if (details.length > 0) throw validationError(details);
      rubricScores = criteria.map((c) => {
        const s = byId.get(c.id);
        return { criterionId: c.id, points: s.points, comment: s.comment };
      });
      score = Math.round(rubricScores.reduce((sum, s) => sum + s.points * 100, 0)) / 100;
    } else {
      if (req.body.score === undefined) throw validationError([{ path: 'score', message: '1–5 arası puan gerekli' }]);
      score = req.body.score;
    }

    await pool.query(
      `UPDATE peer_review_assignments
          SET score = $2, comment = $3, rubric_scores = $4::jsonb, submitted_at = now()
        WHERE id = $1`,
      [pr.id, score, req.body.comment, rubricScores ? JSON.stringify(rubricScores) : null],
    );
    // "Akran Destekçisi" rozeti; hata fırlatmaz
    await evaluateCourseBadges(pr.course_id, [pr.reviewer_id]);
    const { rows: [row] } = await pool.query(`${REVIEW_SELECT} WHERE pr.id = $1`, [pr.id]);
    res.status(200).json({
      review: {
        ...reviewFields(row),
        author: settings.anonymous ? null : { id: row.author_id, fullName: row.author_name },
        submission: submissionOf(row),
      },
    });
  },
);

module.exports = { assignmentPeerReviewRouter: assignmentRouter, peerReviewsRouter };
