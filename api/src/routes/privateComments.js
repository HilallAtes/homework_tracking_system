// /api/assignments/:id/private-comments — ödeve özel yorumlar (Google Classroom "Özel yorumlar")
// ve /api/assignments/:id/excusals/:studentId — ödevden muaf tutma (Canvas "Excused").
//
// Özel yorum konuşması öğrenci başınadır (grup ödevinde de her üyenin kendi konuşması vardır);
// yalnızca o öğrenci ve dersin eğitmeni görür. Teslim ya da not gerekmez.
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireCourseInstructor, validate } = require('../middleware');
const { notify } = require('../notifications/notify');
const { validationError } = require('../services/assignments');

const router = express.Router();

const positiveId = z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number);
const idParams = z.object({ id: positiveId });
const studentParams = z.object({ id: positiveId, studentId: positiveId });
const threadQuery = z.object({ studentId: positiveId.optional() });

const commentBodySchema = z.object({
  body: z.string({ message: 'Yorum metin olmalı' }).trim()
    .min(1, 'Yorum boş olamaz')
    .max(2000, 'Yorum en fazla 2000 karakter olabilir'),
});

const excusalBodySchema = z.object({
  reason: z.string({ message: 'Açıklama metin olmalı' }).trim()
    .max(500, 'Açıklama en fazla 500 karakter olabilir')
    .default(''),
}).default({});

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

const COMMENT_SELECT = `
  SELECT pc.id, pc.assignment_id, pc.student_id, pc.author_id, pc.body, pc.created_at,
         u.full_name AS author_name, u.role AS author_role
    FROM assignment_private_comments pc
    JOIN users u ON u.id = pc.author_id
`;

function formatComment(r) {
  return {
    id: r.id,
    assignmentId: r.assignment_id,
    studentId: r.student_id,
    author: { id: r.author_id, fullName: r.author_name, role: r.author_role },
    body: r.body,
    createdAt: iso(r.created_at),
  };
}

// Öğrenci ödevin atandığı, derse kayıtlı öğrenci mi? Değilse 400.
async function assertAssignedStudent(assignment, studentId) {
  const { rows: [row] } = await pool.query(
    'SELECT is_assigned_to($3, student_id) AS assigned FROM enrollments WHERE course_id = $1 AND student_id = $2',
    [assignment.course_id, studentId, assignment.id],
  );
  if (!row) throw validationError([{ path: 'studentId', message: 'Öğrenci bu derse kayıtlı değil' }]);
  if (!row.assigned) throw validationError([{ path: 'studentId', message: 'Ödev bu öğrenciye atanmamış' }]);
}

// Konuşmanın tarafını belirler: { assignment, studentId, instructorId, isInstructor }.
// Öğrenci: yalnızca kendi konuşması; taslak ya da kendisine atanmamış ödev 404.
// Eğitmen: yalnızca kendi dersi; ?studentId= zorunlu (body ile POST'ta da sorgudan alınır).
async function resolveThread(req) {
  const { rows: [assignment] } = await pool.query(
    `SELECT a.id, a.course_id, a.title, a.is_published, c.instructor_id
       FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.id = $1`,
    [req.params.id],
  );
  if (!assignment) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');

  if (req.user.role === 'instructor') {
    if (assignment.instructor_id !== req.user.id) throw new AppError(403, 'FORBIDDEN', 'Bu ödevin eğitmeni değilsiniz');
    const studentId = req.query.studentId;
    if (!studentId) throw validationError([{ path: 'studentId', message: 'studentId sorgu parametresi gerekli' }]);
    await assertAssignedStudent(assignment, studentId);
    return { assignment, studentId, isInstructor: true };
  }

  if (req.user.role !== 'student') throw new AppError(403, 'FORBIDDEN', 'Bu ödeve erişim yetkiniz yok');
  const { rowCount } = await pool.query(
    'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
    [assignment.course_id, req.user.id],
  );
  if (rowCount === 0) throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
  if (!assignment.is_published) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');
  const { rows: [assigned] } = await pool.query('SELECT is_assigned_to($1, $2) AS ok', [assignment.id, req.user.id]);
  if (!assigned.ok) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');
  return { assignment, studentId: req.user.id, isInstructor: false };
}

// Eğitmen özeti: konuşması olan öğrenciler (ada göre). awaitingReply: son mesaj öğrenciden.
router.get(
  '/:id/private-comments/summary',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParams }),
  async (req, res) => {
    const { rows } = await pool.query(
      `SELECT pc.student_id, u.full_name, u.email,
              COUNT(*)::int AS count,
              MAX(pc.created_at) AS last_message_at,
              (ARRAY_AGG(pc.author_id ORDER BY pc.created_at DESC, pc.id DESC))[1] AS last_author_id
         FROM assignment_private_comments pc
         JOIN users u ON u.id = pc.student_id
        WHERE pc.assignment_id = $1
        GROUP BY pc.student_id, u.full_name, u.email
        ORDER BY u.full_name, pc.student_id`,
      [req.assignment.id],
    );
    res.status(200).json({
      items: rows.map((r) => ({
        student: { id: r.student_id, fullName: r.full_name, email: r.email },
        count: r.count,
        lastMessageAt: iso(r.last_message_at),
        awaitingReply: r.last_author_id === r.student_id,
      })),
    });
  },
);

router.get(
  '/:id/private-comments',
  authenticate,
  validate({ params: idParams, query: threadQuery }),
  async (req, res) => {
    const { assignment, studentId } = await resolveThread(req);
    const { rows } = await pool.query(
      `${COMMENT_SELECT} WHERE pc.assignment_id = $1 AND pc.student_id = $2 ORDER BY pc.created_at ASC, pc.id ASC`,
      [assignment.id, studentId],
    );
    res.status(200).json({ items: rows.map(formatComment) });
  },
);

router.post(
  '/:id/private-comments',
  authenticate,
  validate({ params: idParams, query: threadQuery, body: commentBodySchema }),
  async (req, res) => {
    const { assignment, studentId, isInstructor } = await resolveThread(req);
    // Taslak ödevi öğrenci göremez; eğitmen de yayından önce mesaj gönderemez (bildirim sızmasın)
    if (isInstructor && !assignment.is_published) {
      throw new AppError(409, 'NOT_PUBLISHED', 'Taslak ödevde özel yorum yazılamaz; önce ödevi yayınlayın');
    }
    const { rows: [created] } = await pool.query(
      `INSERT INTO assignment_private_comments (assignment_id, student_id, author_id, body)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [assignment.id, studentId, req.user.id, req.body.body],
    );
    const { rows: [row] } = await pool.query(`${COMMENT_SELECT} WHERE pc.id = $1`, [created.id]);
    // Karşı tarafa bildirim (notify hata fırlatmaz)
    if (isInstructor) {
      await notify([studentId], 'private_comment', `Eğitmeninizden özel yorum: ${assignment.title}`, assignment.id);
    } else {
      await notify(
        [assignment.instructor_id],
        'private_comment',
        `${req.user.fullName} özel yorum yazdı: ${assignment.title}`,
        assignment.id,
      );
    }
    res.status(201).json({ comment: formatComment(row) });
  },
);

/* ---------- Muaf tutma ---------- */

function formatExcusal(r) {
  return {
    assignmentId: r.assignment_id,
    studentId: r.student_id,
    reason: r.reason,
    excusedBy: r.excused_by,
    createdAt: iso(r.created_at),
  };
}

// Öğrenciyi ödevden muaf tut (yeniden çağrılırsa açıklama güncellenir). 201 yeni, 200 güncelleme.
router.put(
  '/:id/excusals/:studentId',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: studentParams, body: excusalBodySchema }),
  async (req, res) => {
    const { studentId } = req.params;
    await assertAssignedStudent(req.assignment, studentId);
    const { rows: [row] } = await pool.query(
      `INSERT INTO assignment_excusals (assignment_id, student_id, reason, excused_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (assignment_id, student_id) DO UPDATE
         SET reason = EXCLUDED.reason, excused_by = EXCLUDED.excused_by
       RETURNING *, (xmax = 0) AS inserted`,
      [req.assignment.id, studentId, req.body?.reason ?? '', req.user.id],
    );
    res.status(row.inserted ? 201 : 200).json({ excusal: formatExcusal(row) });
  },
);

router.delete(
  '/:id/excusals/:studentId',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: studentParams }),
  async (req, res) => {
    const { rowCount } = await pool.query(
      'DELETE FROM assignment_excusals WHERE assignment_id = $1 AND student_id = $2',
      [req.assignment.id, req.params.studentId],
    );
    if (rowCount === 0) throw new AppError(404, 'NOT_FOUND', 'Öğrenci bu ödevden muaf değil');
    res.status(204).end();
  },
);

module.exports = router;
