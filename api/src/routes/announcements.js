// Ders duyuruları ("Duyurular"): eğitmen duyuru paylaşır/düzenler/siler, kayıtlı öğrenciler
// ve eğitmen okur ve yorum yazar. Listeleme ve oluşturma /api/courses/:id/announcements,
// tek duyuru ve yorum uçları /api/announcements/:id altındadır.
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireCourseInstructor, validate } = require('../middleware');
const { notify } = require('../notifications/notify');

const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const idString = z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number);

const idParamSchema = z.object({ id: idString });
const commentParamSchema = z.object({ id: idString, commentId: idString });

const titleField = z.string().trim().min(1, 'Başlık boş olamaz').max(200, 'Başlık en fazla 200 karakter olabilir');
const bodyField = z.string().trim().min(1, 'Duyuru metni boş olamaz')
  .max(10000, 'Duyuru metni en fazla 10000 karakter olabilir');

const createSchema = z.object({
  title: titleField,
  body: bodyField,
  isPinned: z.boolean().optional().default(false),
});

const updateSchema = z.object({
  title: titleField.optional(),
  body: bodyField.optional(),
  isPinned: z.boolean().optional(),
});

const commentSchema = z.object({
  body: z.string().trim().min(1, 'Yorum boş olamaz').max(2000, 'Yorum en fazla 2000 karakter olabilir'),
});

const ANNOUNCEMENT_SELECT = `
  SELECT a.*, u.full_name AS author_full_name,
         (SELECT COUNT(*)::int FROM announcement_comments ac WHERE ac.announcement_id = a.id) AS comment_count
  FROM announcements a
  JOIN users u ON u.id = a.author_id
`;

function formatAnnouncement(row) {
  return {
    id: row.id,
    courseId: row.course_id,
    title: row.title,
    body: row.body,
    isPinned: row.is_pinned,
    author: { id: row.author_id, fullName: row.author_full_name },
    commentCount: Number(row.comment_count ?? 0),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function formatComment(row) {
  return {
    id: row.id,
    announcementId: row.announcement_id,
    body: row.body,
    author: { id: row.author_id, fullName: row.author_full_name, role: row.author_role },
    createdAt: iso(row.created_at),
  };
}

// Dersin eğitmeni ya da derse kayıtlı öğrenci mi? Değilse 403. Döner: eğitmen mi.
async function assertCourseMember(course, user) {
  if (user.role === 'instructor' && course.instructor_id === user.id) return true;
  if (user.role !== 'student') throw new AppError(403, 'FORBIDDEN', 'Bu dersin duyurularına erişim yetkiniz yok');
  const { rowCount } = await pool.query(
    'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
    [course.id, user.id],
  );
  if (rowCount === 0) throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
  return false;
}

// Yoldaki duyuruyu dersiyle birlikte yükler ve erişimi denetler.
// instructorOnly: yalnızca dersin eğitmeni (düzenleme/silme).
function loadAnnouncement({ instructorOnly = false } = {}) {
  return async (req, res, next) => {
    const { rows: [row] } = await pool.query(
      `SELECT a.*, c.instructor_id, c.code AS course_code
       FROM announcements a JOIN courses c ON c.id = a.course_id
       WHERE a.id = $1`,
      [req.params.id],
    );
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Duyuru bulunamadı');
    const isInstructor = await assertCourseMember({ id: row.course_id, instructor_id: row.instructor_id }, req.user);
    if (instructorOnly && !isInstructor) {
      throw new AppError(403, 'FORBIDDEN', 'Duyuruyu yalnızca dersin eğitmeni değiştirebilir');
    }
    req.announcement = row;
    req.isCourseInstructor = isInstructor;
    return next();
  };
}

/* ---------- /api/courses/:id/announcements ---------- */
const courseAnnouncementsRouter = express.Router();

// Sabitlenenler önce, sonra en yeni
courseAnnouncementsRouter.get(
  '/:id/announcements',
  authenticate,
  validate({ params: idParamSchema }),
  async (req, res) => {
    const { rows: [course] } = await pool.query('SELECT id, instructor_id FROM courses WHERE id = $1', [req.params.id]);
    if (!course) throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');
    await assertCourseMember(course, req.user);

    const { rows } = await pool.query(
      `${ANNOUNCEMENT_SELECT} WHERE a.course_id = $1 ORDER BY a.is_pinned DESC, a.created_at DESC, a.id DESC`,
      [course.id],
    );
    res.status(200).json({ items: rows.map(formatAnnouncement) });
  },
);

courseAnnouncementsRouter.post(
  '/:id/announcements',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema, body: createSchema }),
  async (req, res) => {
    const { title, body, isPinned } = req.body;
    const { rows: [inserted] } = await pool.query(
      `INSERT INTO announcements (course_id, author_id, title, body, is_pinned)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [req.course.id, req.user.id, title, body, isPinned],
    );
    const { rows: [row] } = await pool.query(`${ANNOUNCEMENT_SELECT} WHERE a.id = $1`, [inserted.id]);

    // Bildirim duyuru kaydedildikten sonra gider; hata fırlatmaz. related_id → ders id'si
    const { rows: students } = await pool.query(
      'SELECT student_id FROM enrollments WHERE course_id = $1',
      [req.course.id],
    );
    await notify(
      students.map((s) => s.student_id),
      'announcement',
      `Yeni duyuru (${req.course.code}): ${title}`,
      req.course.id,
    );

    res.status(201).json({ announcement: formatAnnouncement(row) });
  },
);

/* ---------- /api/announcements ---------- */
const announcementsRouter = express.Router();

announcementsRouter.patch(
  '/:id',
  authenticate,
  validate({ params: idParamSchema, body: updateSchema }),
  loadAnnouncement({ instructorOnly: true }),
  async (req, res) => {
    const { title, body, isPinned } = req.body;
    // "Düzenlendi" bilgisi yalnızca metin değişince güncellenir; sabitleme updated_at'i değiştirmez
    await pool.query(
      `UPDATE announcements SET
         title = COALESCE($2, title),
         body = COALESCE($3, body),
         is_pinned = COALESCE($4, is_pinned),
         updated_at = CASE WHEN $2::text IS NOT NULL OR $3::text IS NOT NULL THEN now() ELSE updated_at END
       WHERE id = $1`,
      [req.announcement.id, title ?? null, body ?? null, isPinned ?? null],
    );
    const { rows: [row] } = await pool.query(`${ANNOUNCEMENT_SELECT} WHERE a.id = $1`, [req.announcement.id]);
    res.status(200).json({ announcement: formatAnnouncement(row) });
  },
);

announcementsRouter.delete(
  '/:id',
  authenticate,
  validate({ params: idParamSchema }),
  loadAnnouncement({ instructorOnly: true }),
  async (req, res) => {
    await pool.query('DELETE FROM announcements WHERE id = $1', [req.announcement.id]);
    res.status(204).end();
  },
);

const COMMENT_SELECT = `
  SELECT ac.*, u.full_name AS author_full_name, u.role AS author_role
  FROM announcement_comments ac
  JOIN users u ON u.id = ac.author_id
`;

// Yorumlar eskiden yeniye
announcementsRouter.get(
  '/:id/comments',
  authenticate,
  validate({ params: idParamSchema }),
  loadAnnouncement(),
  async (req, res) => {
    const { rows } = await pool.query(
      `${COMMENT_SELECT} WHERE ac.announcement_id = $1 ORDER BY ac.created_at ASC, ac.id ASC`,
      [req.announcement.id],
    );
    res.status(200).json({ items: rows.map(formatComment) });
  },
);

announcementsRouter.post(
  '/:id/comments',
  authenticate,
  validate({ params: idParamSchema, body: commentSchema }),
  loadAnnouncement(),
  async (req, res) => {
    const { rows: [inserted] } = await pool.query(
      'INSERT INTO announcement_comments (announcement_id, author_id, body) VALUES ($1, $2, $3) RETURNING id',
      [req.announcement.id, req.user.id, req.body.body],
    );
    const { rows: [row] } = await pool.query(`${COMMENT_SELECT} WHERE ac.id = $1`, [inserted.id]);
    res.status(201).json({ comment: formatComment(row) });
  },
);

// Yorum sahibi kendi yorumunu, dersin eğitmeni her yorumu silebilir
announcementsRouter.delete(
  '/:id/comments/:commentId',
  authenticate,
  validate({ params: commentParamSchema }),
  loadAnnouncement(),
  async (req, res) => {
    const { rows: [comment] } = await pool.query(
      'SELECT id, author_id FROM announcement_comments WHERE id = $1 AND announcement_id = $2',
      [req.params.commentId, req.announcement.id],
    );
    if (!comment) throw new AppError(404, 'NOT_FOUND', 'Yorum bulunamadı');
    if (!req.isCourseInstructor && comment.author_id !== req.user.id) {
      throw new AppError(403, 'FORBIDDEN', 'Yalnızca kendi yorumunuzu silebilirsiniz');
    }
    await pool.query('DELETE FROM announcement_comments WHERE id = $1', [comment.id]);
    res.status(204).end();
  },
);

module.exports = { courseAnnouncementsRouter, announcementsRouter, formatAnnouncement, formatComment };
