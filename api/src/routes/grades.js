// /api/grades — not geri bildirimleri (#22).
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, validate } = require('../middleware');
const { formatFeedback, FEEDBACK_SELECT } = require('../services/grades');

const router = express.Router();

const idParamSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

const feedbackBodySchema = z.object({
  body: z.string({ message: 'Yorum metin olmalı' }).trim()
    .min(1, 'Yorum boş olamaz')
    .max(2000, 'Yorum en fazla 2000 karakter olabilir'),
});

// Not yoksa 404; dersin eğitmeni ve notun sahibi öğrenci (grup tesliminde grubun üyeleri) dışındakiler 403.
// Taslak (geri verilmemiş) not öğrenci için yok sayılır (404): geri bildirim de not geri verilince açılır.
async function loadGradeForParticipant(req) {
  const { rows: [grade] } = await pool.query(
    `SELECT g.id, g.returned_at, c.instructor_id,
            is_submission_of(s.student_id, s.group_id, $2) AS is_owner
       FROM grades g
       JOIN submissions s ON s.id = g.submission_id
       JOIN assignments a ON a.id = s.assignment_id
       JOIN courses c ON c.id = a.course_id
      WHERE g.id = $1`,
    [req.params.id, req.user.id],
  );
  if (!grade) throw new AppError(404, 'NOT_FOUND', 'Not bulunamadı');
  const isInstructor = req.user.role === 'instructor' && grade.instructor_id === req.user.id;
  // Grup tesliminin notu grubun tüm üyelerinindir
  const isOwner = req.user.role === 'student' && grade.is_owner;
  if (!isInstructor && !isOwner) throw new AppError(403, 'FORBIDDEN', 'Bu nota erişim yetkiniz yok');
  if (isOwner && grade.returned_at === null) throw new AppError(404, 'NOT_FOUND', 'Not bulunamadı');
  return grade;
}

router.get('/:id/feedback', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const grade = await loadGradeForParticipant(req);
  const { rows } = await pool.query(
    `${FEEDBACK_SELECT} WHERE f.grade_id = $1 ORDER BY f.created_at ASC, f.id ASC`,
    [grade.id],
  );
  res.status(200).json({ items: rows.map(formatFeedback) });
});

router.post(
  '/:id/feedback',
  authenticate,
  validate({ params: idParamSchema, body: feedbackBodySchema }),
  async (req, res) => {
    const grade = await loadGradeForParticipant(req);
    const { rows: [created] } = await pool.query(
      'INSERT INTO feedback (grade_id, author_id, body) VALUES ($1, $2, $3) RETURNING id',
      [grade.id, req.user.id, req.body.body],
    );
    const { rows: [row] } = await pool.query(`${FEEDBACK_SELECT} WHERE f.id = $1`, [created.id]);
    res.status(201).json({ feedback: formatFeedback(row) });
  },
);

module.exports = router;
