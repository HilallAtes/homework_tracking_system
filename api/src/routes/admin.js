const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireRole, validate, formatUser } = require('../middleware');

const router = express.Router();

router.use(authenticate, requireRole('admin'));

function positiveIntParam(defaultVal, maxVal) {
  let schema = z.union([
    z.number().int().min(1, 'En az 1 olmalı'),
    z.string().regex(/^[1-9]\d*$/, 'Pozitif tam sayı olmalı').transform(Number),
  ]);
  if (maxVal !== undefined) {
    schema = schema.refine((n) => n <= maxVal, {
      message: `En fazla ${maxVal} olabilir`,
    });
  }
  return schema.optional().default(defaultVal);
}

const listUsersQuerySchema = z.object({
  role: z.enum(['admin', 'instructor', 'student']).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  q: z.string().trim().optional(),
  page: positiveIntParam(1),
  pageSize: positiveIntParam(20, 100),
});

const idParamSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

const updateRoleSchema = z.object({
  role: z.enum(['admin', 'instructor', 'student']),
});

const updateStatusSchema = z.object({
  isActive: z.boolean(),
});

router.get('/users', validate({ query: listUsersQuerySchema }), async (req, res) => {
  const { role, status, q, page, pageSize } = req.query;

  const conditions = [];
  const params = [];

  if (role) {
    params.push(role);
    conditions.push(`role = $${params.length}`);
  }

  if (status) {
    params.push(status === 'active');
    conditions.push(`is_active = $${params.length}`);
  }

  if (q && q.length > 0) {
    params.push(`%${q}%`);
    conditions.push(`(full_name ILIKE $${params.length} OR email ILIKE $${params.length})`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countResult = await pool.query(
    `SELECT COUNT(*)::int AS total FROM users ${whereClause}`,
    params,
  );
  const total = countResult.rows[0].total;

  const offset = (page - 1) * pageSize;
  const itemsResult = await pool.query(
    `SELECT id, email, full_name, role, is_active, created_at
     FROM users
     ${whereClause}
     ORDER BY created_at DESC, id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pageSize, offset],
  );

  res.status(200).json({
    items: itemsResult.rows.map(formatUser),
    page,
    pageSize,
    total,
  });
});

router.patch(
  '/users/:id/role',
  validate({ params: idParamSchema, body: updateRoleSchema }),
  async (req, res) => {
    const targetId = req.params.id;
    const { role } = req.body;

    const { rows } = await pool.query(
      `SELECT id, email, full_name, role, is_active, created_at
       FROM users
       WHERE id = $1`,
      [targetId],
    );

    const targetUser = rows[0];
    if (!targetUser) {
      throw new AppError(404, 'NOT_FOUND', 'Kullanıcı bulunamadı');
    }

    if (targetUser.id === req.user.id) {
      throw new AppError(409, 'CANNOT_MODIFY_SELF', 'Admin kendi rolünü değiştiremez');
    }

    if (role !== 'instructor') {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM courses WHERE instructor_id = $1 LIMIT 1',
        [targetId],
      );
      if (rowCount > 0) {
        throw new AppError(
          409,
          'CONFLICT',
          'Dersi olan eğitmenin rolü değiştirilemez; önce dersler başka eğitmene geçmeli',
        );
      }
    }

    const { rows: updatedRows } = await pool.query(
      `UPDATE users
       SET role = $1
       WHERE id = $2
       RETURNING id, email, full_name, role, is_active, created_at`,
      [role, targetId],
    );

    res.status(200).json({ user: formatUser(updatedRows[0]) });
  },
);

router.patch(
  '/users/:id/status',
  validate({ params: idParamSchema, body: updateStatusSchema }),
  async (req, res) => {
    const targetId = req.params.id;
    const { isActive } = req.body;

    const { rows } = await pool.query(
      `SELECT id, email, full_name, role, is_active, created_at
       FROM users
       WHERE id = $1`,
      [targetId],
    );

    const targetUser = rows[0];
    if (!targetUser) {
      throw new AppError(404, 'NOT_FOUND', 'Kullanıcı bulunamadı');
    }

    if (targetUser.id === req.user.id) {
      throw new AppError(409, 'CANNOT_MODIFY_SELF', 'Admin kendi hesap durumunu değiştiremez');
    }

    const { rows: updatedRows } = await pool.query(
      `UPDATE users
       SET is_active = $1
       WHERE id = $2
       RETURNING id, email, full_name, role, is_active, created_at`,
      [isActive, targetId],
    );

    res.status(200).json({ user: formatUser(updatedRows[0]) });
  },
);

module.exports = router;
