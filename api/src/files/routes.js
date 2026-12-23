const path = require('path');
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireCourseInstructor, validate } = require('../middleware');
const { getFileStore, lazyUploader, INSTRUCTION_FILE_RULES, formatFile } = require('./index');

const fileIdParams = z.object({
  fileId: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

// Dosyayı orijinal adıyla akıtır. Diskteki yol yalnızca UUID addan üretilir (pathOf);
// storage/ hiçbir yerde statik olarak sunulmaz, dosyaya tek yol bu uçlardır.
async function sendStoredFile(res, kind, row) {
  const filePath = path.resolve(getFileStore().pathOf(kind, row.stored_name));
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  try {
    await new Promise((resolve, reject) => {
      res.download(filePath, row.original_name, (err) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    if (res.headersSent) return; // akış yarıda koptu; yanıt değiştirilemez
    if (err.code === 'ENOENT') throw new AppError(404, 'NOT_FOUND', 'Dosya bulunamadı');
    throw err;
  }
}

// /api/files
const filesRouter = express.Router();
filesRouter.use(authenticate);

// Teslim dosyası: yalnızca dosyanın sahibi öğrenci (grup tesliminde grubun üyeleri), dersin eğitmeni
// ve bu teslim sürümü kendisine akran değerlendirmesi için atanmış öğrenci (derse kayıtlı, ödev
// yayında ve kendisine atanmış olmalı; yalnızca atanan sürümün dosyası)
filesRouter.get('/submissions/:fileId', validate({ params: fileIdParams }), async (req, res) => {
  const { rows: [file] } = await pool.query(
    `SELECT f.*, c.instructor_id, is_submission_of(s.student_id, s.group_id, $2) AS is_owner,
            (a.is_published AND is_assigned_to(a.id, $2)
              AND EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = a.course_id AND e.student_id = $2)
              AND EXISTS (SELECT 1 FROM peer_review_settings ps WHERE ps.assignment_id = a.id)
              AND EXISTS (SELECT 1 FROM peer_review_assignments pr
                           WHERE pr.submission_id = s.id AND pr.reviewer_id = $2)) AS is_peer_reviewer
     FROM submission_files f
     JOIN submissions s ON s.id = f.submission_id
     JOIN assignments a ON a.id = s.assignment_id
     JOIN courses c ON c.id = a.course_id
     WHERE f.id = $1`,
    [req.params.fileId, req.user.id],
  );
  if (!file) throw new AppError(404, 'NOT_FOUND', 'Dosya bulunamadı');

  const { id, role } = req.user;
  const isOwner = role === 'student' && (file.is_owner || file.is_peer_reviewer);
  const isInstructor = role === 'instructor' && file.instructor_id === id;
  if (!isOwner && !isInstructor) throw new AppError(403, 'FORBIDDEN', 'Bu dosyayı indirme yetkiniz yok');

  await sendStoredFile(res, 'submissions', file);
});

// Yönerge dosyası: dersin eğitmeni ve derse kayıtlı öğrenciler (öğrenci için ödev yayında olmalı)
filesRouter.get('/assignments/:fileId', validate({ params: fileIdParams }), async (req, res) => {
  const { rows: [file] } = await pool.query(
    `SELECT f.*, a.is_published, is_assigned_to(a.id, $2) AS assigned, c.instructor_id,
            EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = a.course_id AND e.student_id = $2) AS enrolled
     FROM assignment_files f
     JOIN assignments a ON a.id = f.assignment_id
     JOIN courses c ON c.id = a.course_id
     WHERE f.id = $1`,
    [req.params.fileId, req.user.id],
  );
  if (!file) throw new AppError(404, 'NOT_FOUND', 'Dosya bulunamadı');

  const { id, role } = req.user;
  const isInstructor = role === 'instructor' && file.instructor_id === id;
  const isStudent = role === 'student' && file.enrolled;
  if (!isInstructor && !isStudent) throw new AppError(403, 'FORBIDDEN', 'Bu dosyayı indirme yetkiniz yok');
  // Öğrenci yayında olmayan ya da kendisine atanmamış ödevi göremez (docs/api.md, Genel kurallar)
  if (isStudent && (!file.is_published || !file.assigned)) throw new AppError(404, 'NOT_FOUND', 'Dosya bulunamadı');

  await sendStoredFile(res, 'assignments', file);
});

// Materyal dosyası: dersin eğitmeni ve derse kayıtlı öğrenciler (öğrenci için materyal yayında olmalı).
// Öğrencinin indirmesi materyali "görüldü" sayar.
filesRouter.get('/materials/:fileId', validate({ params: fileIdParams }), async (req, res) => {
  const { rows: [file] } = await pool.query(
    `SELECT f.*, m.is_published, c.instructor_id,
            EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = m.course_id AND e.student_id = $2) AS enrolled
     FROM material_files f
     JOIN course_materials m ON m.id = f.material_id
     JOIN courses c ON c.id = m.course_id
     WHERE f.id = $1`,
    [req.params.fileId, req.user.id],
  );
  if (!file) throw new AppError(404, 'NOT_FOUND', 'Dosya bulunamadı');

  const { id, role } = req.user;
  const isInstructor = role === 'instructor' && file.instructor_id === id;
  const isStudent = role === 'student' && file.enrolled;
  if (!isInstructor && !isStudent) throw new AppError(403, 'FORBIDDEN', 'Bu dosyayı indirme yetkiniz yok');
  if (isStudent && !file.is_published) throw new AppError(404, 'NOT_FOUND', 'Dosya bulunamadı');

  if (isStudent) {
    await pool.query(
      `INSERT INTO material_views (material_id, student_id) VALUES ($1, $2)
       ON CONFLICT (material_id, student_id) DO UPDATE SET last_viewed_at = now()`,
      [file.material_id, id],
    );
  }
  await sendStoredFile(res, 'materials', file);
});

// /api/assignments
const assignmentFilesRouter = express.Router();

// Yetki kontrolü dosya okunmadan önce yapılır: yetkisiz isteğin dosyası diske hiç yazılmaz
assignmentFilesRouter.post(
  '/:id/files',
  authenticate,
  requireCourseInstructor('assignment'),
  lazyUploader(async () => INSTRUCTION_FILE_RULES),
  async (req, res) => {
    const store = getFileStore();
    const saved = await store.save('assignments', req.file);
    let row;
    try {
      ({ rows: [row] } = await pool.query(
        `INSERT INTO assignment_files
           (assignment_id, uploaded_by, stored_name, original_name, ext, size_bytes, checksum_sha256)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [req.assignment.id, req.user.id, saved.storedName, saved.originalName, saved.ext, saved.sizeBytes,
          saved.checksum],
      ));
    } catch (err) {
      await store.remove('assignments', saved.storedName);
      throw err;
    }
    res.status(201).json({ file: formatFile(row) });
  },
);

module.exports = { filesRouter, assignmentFilesRouter };
