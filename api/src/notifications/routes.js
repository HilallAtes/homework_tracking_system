const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, validate } = require('../middleware');

const router = express.Router();

router.use(authenticate);

const intParam = (defaultVal, maxVal) => z
  .string()
  .regex(/^[1-9]\d*$/, 'Pozitif tam sayı olmalı')
  .transform(Number)
  .refine((n) => n <= maxVal, { message: `En fazla ${maxVal} olabilir` })
  .optional()
  .default(defaultVal);

const listQuerySchema = z.object({
  unread: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  page: intParam(1, Number.MAX_SAFE_INTEGER),
  pageSize: intParam(20, 100),
});

const idParamSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

function formatNotification(row) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    relatedId: row.related_id,
    isRead: row.is_read,
    readAt: iso(row.read_at),
    createdAt: iso(row.created_at),
  };
}

router.get('/', validate({ query: listQuerySchema }), async (req, res) => {
  const { unread, page, pageSize } = req.query;
  const userId = req.user.id;
  const filter = unread ? 'AND NOT is_read' : '';

  const [{ rows }, { rows: [counts] }] = await Promise.all([
    pool.query(
      `SELECT * FROM notifications
       WHERE user_id = $1 ${filter}
       ORDER BY created_at DESC, id DESC
       LIMIT $2 OFFSET $3`,
      [userId, pageSize, (page - 1) * pageSize],
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE NOT is_read)::int AS unread
       FROM notifications WHERE user_id = $1`,
      [userId],
    ),
  ]);

  res.json({
    items: rows.map(formatNotification),
    page,
    pageSize,
    total: unread ? counts.unread : counts.total,
    unreadCount: counts.unread,
  });
});

// /read-all, /:id/read'den önce tanımlanır; yoksa "read-all" bir id gibi eşleşmeye çalışılır
router.patch('/read-all', async (req, res) => {
  const { rowCount } = await pool.query(
    'UPDATE notifications SET is_read = TRUE, read_at = now() WHERE user_id = $1 AND NOT is_read',
    [req.user.id],
  );
  res.json({ updated: rowCount });
});

router.patch('/:id/read', validate({ params: idParamSchema }), async (req, res) => {
  // Zaten okunmuşsa read_at ilk okunma zamanında kalır
  const { rows: [row] } = await pool.query(
    `UPDATE notifications
     SET is_read = TRUE, read_at = COALESCE(read_at, now())
     WHERE id = $1 AND user_id = $2
     RETURNING *`,
    [req.params.id, req.user.id],
  );
  if (row) return res.json({ notification: formatNotification(row) });

  const { rowCount } = await pool.query('SELECT 1 FROM notifications WHERE id = $1', [req.params.id]);
  if (rowCount === 0) throw new AppError(404, 'NOT_FOUND', 'Bildirim bulunamadı');
  throw new AppError(403, 'FORBIDDEN', 'Bu bildirim size ait değil');
});

module.exports = router;
