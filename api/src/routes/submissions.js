// /api/submissions — notlandırma (#22).
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, validate } = require('../middleware');
const { notify } = require('../notifications/notify');
const { formatGrade, GRADE_SELECT } = require('../services/grades');
const {
  cents, rubricScoresSchema, loadRubricScores, withRubricScores,
} = require('../services/rubrics');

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
      `SELECT s.id, s.assignment_id, s.student_id, s.version, s.is_late,
              a.title, a.max_points, a.late_penalty_percent, c.instructor_id,
              (SELECT MAX(version) FROM submissions
                WHERE assignment_id = s.assignment_id AND student_id = s.student_id) AS latest_version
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
        `WITH prev AS (SELECT points FROM grades WHERE submission_id = $1)
         INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by)
         VALUES ($1, $2::numeric, ROUND($2::numeric * $3 / 100, 2), $4)
         ON CONFLICT (submission_id) DO UPDATE SET
           points = EXCLUDED.points,
           late_penalty_applied = EXCLUDED.late_penalty_applied,
           graded_by = EXCLUDED.graded_by,
           graded_at = now()
         RETURNING id, (xmax = 0) AS inserted, (SELECT points FROM prev) AS previous_points`,
        [sub.id, points, penaltyPercent, req.user.id],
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

    // Bildirim commit'ten sonra gider; hata fırlatmaz
    await notify([sub.student_id], 'grade_posted', `Notunuz girildi: ${sub.title}`, sub.id);

    res.status(saved.inserted ? 201 : 200).json({
      grade: withRubricScores(formatGrade(row), scores),
      previousPoints: saved.previous_points === null ? null : Number(saved.previous_points),
    });
  },
);

module.exports = router;
