// /api/submissions — notlandırma (#22).
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, validate } = require('../middleware');
const {
  formatGrade, GRADE_SELECT, returnGrades, notifyGradePosted,
} = require('../services/grades');
const {
  cents, rubricScoresSchema, loadRubricScores, withRubricScores,
} = require('../services/rubrics');
const { sameOwner } = require('../services/submissions');

const router = express.Router();

const idParamSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

// points ya da rubricScores'tan en az biri gelmeli. rubricScores gelirse puan ölçüt puanlarının toplamıdır.
const gradeBodySchema = z.object({
  points: z.number({ message: 'Puan sayı olmalı' })
    .min(0, 'Puan negatif olamaz')
    .refine((p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-6, 'Puan en fazla 2 ondalık olabilir')
    .optional(),
  rubricScores: rubricScoresSchema.optional(),
  // true: not kaydedilir ve aynı adımda öğrenciye geri verilir ("Kaydet ve geri ver")
  returnNow: z.boolean({ message: 'returnNow true/false olmalı' }).optional(),
}).refine((b) => b.points !== undefined || b.rubricScores !== undefined, {
  path: ['points'],
  message: 'Puan girilmeli',
});

const invalid = (path, message) => new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
  { path, message },
]);

// rubricScores'u ödevin ölçütlerine göre denetler ve toplam puanı döner
async function rubricTotal(assignmentId, scores) {
  const { rows: criteria } = await pool.query(
    'SELECT id, title, max_points FROM rubric_criteria WHERE assignment_id = $1 ORDER BY position',
    [assignmentId],
  );
  if (criteria.length === 0) throw invalid('rubricScores', 'Bu ödevde rubrik tanımlı değil');
  const byId = new Map(criteria.map((c) => [c.id, c]));
  let total = 0;
  scores.forEach((s, i) => {
    const c = byId.get(s.criterionId);
    if (!c) throw invalid(`rubricScores.${i}.criterionId`, 'Ölçüt bu ödevin rubriğinde yok');
    if (cents(s.points) > cents(c.max_points)) {
      throw invalid(`rubricScores.${i}.points`, `"${c.title}" için puan en fazla ${Number(c.max_points)} olabilir`);
    }
    total += cents(s.points);
  });
  if (scores.length !== criteria.length) throw invalid('rubricScores', 'Rubrikteki tüm ölçütler puanlanmalı');
  return total / 100;
}

router.put(
  '/:id/grade',
  authenticate,
  validate({ params: idParamSchema, body: gradeBodySchema }),
  async (req, res) => {
    const { rows: [sub] } = await pool.query(
      `SELECT s.id, s.assignment_id, s.student_id, s.group_id, s.version, s.is_late,
              a.title, a.max_points, a.late_penalty_percent, c.instructor_id,
              (SELECT MAX(s2.version) FROM submissions s2
                WHERE s2.assignment_id = s.assignment_id AND ${sameOwner('s2', 's')}) AS latest_version
         FROM submissions s
         JOIN assignments a ON a.id = s.assignment_id
         JOIN courses c ON c.id = a.course_id
        WHERE s.id = $1`,
      [req.params.id],
    );
    if (!sub) throw new AppError(404, 'NOT_FOUND', 'Teslim bulunamadı');
    if (req.user.role !== 'instructor' || sub.instructor_id !== req.user.id) {
      throw new AppError(403, 'FORBIDDEN', 'Bu dersin eğitmeni değilsiniz');
    }

    const { rubricScores } = req.body;
    const returnNow = req.body.returnNow === true;
    let { points } = req.body;
    if (rubricScores) {
      const total = await rubricTotal(sub.assignment_id, rubricScores);
      if (points !== undefined && cents(points) !== cents(total)) {
        throw invalid('points', `Puan ölçüt puanlarının toplamına (${total}) eşit olmalı`);
      }
      points = total;
    }
    if (points > sub.max_points) {
      throw invalid('points', `Puan en fazla ${sub.max_points} olabilir`);
    }
    if (sub.version !== sub.latest_version) {
      throw new AppError(409, 'NOT_LATEST_VERSION', 'Not yalnızca öğrencinin son teslim sürümüne girilebilir');
    }

    // Geç cezası sunucuda hesaplanır: teslim geçse points × yüzde / 100 (2 ondalık), değilse 0
    const penaltyPercent = sub.is_late ? sub.late_penalty_percent : 0;
    const client = await pool.connect();
    let saved;
    try {
      await client.query('BEGIN');
      ({ rows: [saved] } = await client.query(
        // Yeni not taslaktır (returned_at NULL); returnNow ile hemen geri verilir.
        // Geri verilmiş not yeniden notlanınca geri verilmiş kalır; taslak not taslak kalır.
        `WITH prev AS (SELECT points FROM grades WHERE submission_id = $1)
         INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by, returned_at, returned_by)
         VALUES ($1, $2::numeric, ROUND($2::numeric * $3 / 100, 2), $4,
                 CASE WHEN $5::boolean THEN now() END, CASE WHEN $5::boolean THEN $4::int END)
         ON CONFLICT (submission_id) DO UPDATE SET
           points = EXCLUDED.points,
           late_penalty_applied = EXCLUDED.late_penalty_applied,
           graded_by = EXCLUDED.graded_by,
           graded_at = now(),
           returned_at = COALESCE(grades.returned_at, EXCLUDED.returned_at),
           returned_by = CASE WHEN grades.returned_at IS NULL THEN EXCLUDED.returned_by ELSE grades.returned_by END
         RETURNING id, (xmax = 0) AS inserted, (SELECT points FROM prev) AS previous_points,
                   (returned_at IS NOT NULL) AS is_returned`,
        [sub.id, points, penaltyPercent, req.user.id, returnNow],
      ));
      // Ölçüt puanları her notlamada baştan yazılır; rubriksiz (yalnız points) notta silinir
      await client.query('DELETE FROM grade_rubric_scores WHERE grade_id = $1', [saved.id]);
      for (const s of rubricScores || []) {
        await client.query(
          'INSERT INTO grade_rubric_scores (grade_id, criterion_id, points, comment) VALUES ($1, $2, $3, $4)',
          [saved.id, s.criterionId, s.points, s.comment],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      // Notlama sırasında rubrik değiştiyse ölçüt FK'si tutmaz
      if (err && err.code === '23503') throw new AppError(409, 'CONFLICT', 'Rubrik değişti, sayfayı yenileyip tekrar deneyin');
      throw err;
    } finally {
      client.release();
    }
    const { rows: [row] } = await pool.query(`${GRADE_SELECT} WHERE g.id = $1`, [saved.id]);
    const scores = await loadRubricScores([saved.id]);

    // Bildirim commit'ten sonra gider; hata fırlatmaz. Taslak notta bildirim yok:
    // öğrenci notu geri verildiğinde haberdar olur (POST /:id/return ya da returnNow).
    // Grup tesliminde not grubun her üyesi için geçerlidir; bildirim tüm üyelere gider.
    if (saved.is_returned) {
      await notifyGradePosted([{
        studentId: sub.student_id, groupId: sub.group_id, submissionId: sub.id, title: sub.title,
      }]);
    }

    res.status(saved.inserted ? 201 : 200).json({
      grade: withRubricScores(formatGrade(row), scores),
      previousPoints: saved.previous_points === null ? null : Number(saved.previous_points),
    });
  },
);

// Tek notu öğrenciye geri verir. Zaten geri verilmişse bir şey değişmez (200, bildirim yok).
router.post(
  '/:id/return',
  authenticate,
  validate({ params: idParamSchema }),
  async (req, res) => {
    const { rows: [sub] } = await pool.query(
      `SELECT s.id, s.assignment_id, s.version, c.instructor_id, g.id AS grade_id,
              (SELECT MAX(s2.version) FROM submissions s2
                WHERE s2.assignment_id = s.assignment_id AND ${sameOwner('s2', 's')}) AS latest_version
         FROM submissions s
         JOIN assignments a ON a.id = s.assignment_id
         JOIN courses c ON c.id = a.course_id
         LEFT JOIN grades g ON g.submission_id = s.id
        WHERE s.id = $1`,
      [req.params.id],
    );
    if (!sub) throw new AppError(404, 'NOT_FOUND', 'Teslim bulunamadı');
    if (req.user.role !== 'instructor' || sub.instructor_id !== req.user.id) {
      throw new AppError(403, 'FORBIDDEN', 'Bu dersin eğitmeni değilsiniz');
    }
    if (sub.grade_id === null) throw new AppError(409, 'NOT_GRADED', 'Bu teslim henüz notlanmadı');
    if (sub.version !== sub.latest_version) {
      throw new AppError(409, 'NOT_LATEST_VERSION', 'Yalnızca öğrencinin son teslim sürümünün notu geri verilebilir');
    }

    const returned = await returnGrades(pool, {
      assignmentId: sub.assignment_id, submissionIds: [sub.id], userId: req.user.id,
    });
    await notifyGradePosted(returned);

    const { rows: [row] } = await pool.query(`${GRADE_SELECT} WHERE g.id = $1`, [sub.grade_id]);
    const scores = await loadRubricScores([sub.grade_id]);
    res.status(200).json({ grade: withRubricScores(formatGrade(row), scores) });
  },
);

module.exports = router;
