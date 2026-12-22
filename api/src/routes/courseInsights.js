// Ders sayfasındaki "Kaynak önerileri" ve "Güncel gelişmeler" kartları.
// Erişim: dersin eğitmeni, derse kayıtlı öğrenci ve admin.
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, validate } = require('../middleware');
const insights = require('../services/insights');

const router = express.Router();

const idParamSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

async function loadVisibleCourse(req) {
  const { rows: [course] } = await pool.query(
    'SELECT id, code, name, instructor_id FROM courses WHERE id = $1',
    [req.params.id],
  );
  if (!course) throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');

  const { role, id: userId } = req.user;
  if (role === 'admin') return course;
  if (role === 'instructor' && course.instructor_id === userId) return course;
  if (role === 'student') {
    const { rowCount } = await pool.query(
      'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
      [course.id, userId],
    );
    if (rowCount > 0) return course;
    throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
  }
  throw new AppError(403, 'FORBIDDEN', 'Bu derse erişim yetkiniz yok');
}

router.get('/:id/articles', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const course = await loadVisibleCourse(req);
  const body = await insights.getArticles(course);
  // Kaynak o an yanıt vermediyse tarayıcı boş sonucu 5 dk saklamasın; yenileyince tekrar denensin
  res.set('Cache-Control', body.unavailable ? 'no-store' : 'private, max-age=300');
  res.status(200).json(body);
});

router.get('/:id/developments', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const course = await loadVisibleCourse(req);
  const body = await insights.getDevelopments(course);
  res.set('Cache-Control', body.unavailable ? 'no-store' : 'private, max-age=300');
  res.status(200).json(body);
});

module.exports = router;
