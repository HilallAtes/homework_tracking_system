// /api/assignments/:id/rubric — dereceli puanlama anahtarı (rubrik) okuma ve değiştirme.
const express = require('express');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireCourseInstructor, validate } = require('../middleware');
const { idParamSchema, validationError } = require('../services/assignments');
const { cents, rubricBodySchema, loadRubric } = require('../services/rubrics');

const router = express.Router();

// Dersin eğitmeni her zaman, kayıtlı öğrenci yalnızca yayındaki ve kendisine atanmış ödevde görür
router.get('/:id/rubric', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const { rows: [a] } = await pool.query(
    `SELECT a.id, a.is_published, a.course_id, c.instructor_id, is_assigned_to(a.id, $2) AS assigned
       FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.id = $1`,
    [req.params.id, req.user.id],
  );
  if (!a) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');

  if (req.user.role === 'instructor') {
    if (a.instructor_id !== req.user.id) throw new AppError(403, 'FORBIDDEN', 'Bu ödevin eğitmeni değilsiniz');
  } else if (req.user.role === 'student') {
    const { rowCount } = await pool.query(
      'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
      [a.course_id, req.user.id],
    );
    if (rowCount === 0) throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
    if (!a.is_published || !a.assigned) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');
  } else {
    throw new AppError(403, 'FORBIDDEN', 'Bu ödeve erişim yetkiniz yok');
  }

  res.status(200).json({ rubric: await loadRubric(a.id) });
});

// Rubriğin tamamını değiştirir; boş criteria rubriği kaldırır.
// Rubrikle not girildikten sonra değiştirilemez (409 RUBRIC_IN_USE): ölçüt puanları eski yapıya bağlıdır.
router.put(
  '/:id/rubric',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema, body: rubricBodySchema }),
  async (req, res) => {
    const { criteria } = req.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [a] } = await client.query(
        'SELECT id, max_points FROM assignments WHERE id = $1 FOR UPDATE',
        [req.assignment.id],
      );

      const current = await loadRubric(a.id, client);
      if (current.inUse) {
        throw new AppError(409, 'RUBRIC_IN_USE', 'Rubrikle not girilmiş; rubrik artık değiştirilemez');
      }

      if (criteria.length > 0) {
        const total = criteria.reduce((sum, c) => sum + cents(c.maxPoints), 0);
        if (total !== cents(a.max_points)) {
          throw validationError([{
            path: 'criteria',
            message: `Ölçüt puanlarının toplamı (${total / 100}) ödevin azami puanına (${a.max_points}) eşit olmalı`,
          }]);
        }
      }

      await client.query('DELETE FROM rubric_criteria WHERE assignment_id = $1', [a.id]);
      for (const [i, c] of criteria.entries()) {
        await client.query(
          `INSERT INTO rubric_criteria (assignment_id, position, title, description, max_points, levels)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [a.id, i, c.title, c.description, c.maxPoints, JSON.stringify(c.levels)],
        );
      }
      const rubric = await loadRubric(a.id, client);
      await client.query('COMMIT');
      res.status(200).json({ rubric });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },
);

module.exports = router;
