// /api/submissions — notlandırma (#22).
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, validate } = require('../middleware');
const { notify } = require('../notifications/notify');
const { formatGrade, GRADE_SELECT } = require('../services/grades');

const router = express.Router();

const idParamSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

const gradeBodySchema = z.object({
  points: z.number({ message: 'Puan sayı olmalı' })
    .min(0, 'Puan negatif olamaz')
    .refine((p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-6, 'Puan en fazla 2 ondalık olabilir'),
});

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

    const { points } = req.body;
    if (points > sub.max_points) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
        { path: 'points', message: `Puan en fazla ${sub.max_points} olabilir` },
      ]);
    }
    if (sub.version !== sub.latest_version) {
      throw new AppError(409, 'NOT_LATEST_VERSION', 'Not yalnızca öğrencinin son teslim sürümüne girilebilir');
    }

    // Geç cezası sunucuda hesaplanır: teslim geçse points × yüzde / 100 (2 ondalık), değilse 0
    const penaltyPercent = sub.is_late ? sub.late_penalty_percent : 0;
    const { rows: [saved] } = await pool.query(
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
    );
    const { rows: [row] } = await pool.query(`${GRADE_SELECT} WHERE g.id = $1`, [saved.id]);

    // Bildirim commit'ten sonra gider; hata fırlatmaz
    await notify([sub.student_id], 'grade_posted', `Notunuz girildi: ${sub.title}`, sub.id);

    res.status(saved.inserted ? 201 : 200).json({
      grade: formatGrade(row),
      previousPoints: saved.previous_points === null ? null : Number(saved.previous_points),
    });
  },
);

module.exports = router;
