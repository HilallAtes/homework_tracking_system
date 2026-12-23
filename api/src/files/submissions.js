const express = require('express');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireEnrollment } = require('../middleware');
const { getFileStore, lazyUploader, formatFile } = require('./index');

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

// POST /api/assignments/:id/submissions — teslim yükleme hattı (#18, docs/is-bolumu.pdf §3.1)
//
//  1. authenticate + requireEnrollment: derse kayıtlı öğrenci, ödev yayında (değilse 404)
//  2. kurallar ödev satırından: allowed_extensions, max_file_size_bytes
//  3. checkDeadline 1. kontrol: süre geçmişse dosya hiç okunmadan 403 DEADLINE_PASSED
//  4–6. multer + doğrulama (#13): 413 / 400 / 415
//  7. storage/submissions/<uuid>'e taşıma + SHA-256 (#12)
//  8. tek transaction: checkDeadline 2. kontrol → createSubmission → submission_files satırı.
//     Herhangi biri başarısız olursa transaction geri alınır ve diskteki dosya silinir.
//  9. 201: sürüm, isLate, dosya bilgileri
//
// checkDeadline / createSubmission Üye 2'nin servisleridir (docs/api.md, Katmanlar arası
// fonksiyonlar); testlerde sahteleri verilebilsin diye parametre olarak alınır.
function createSubmissionRouter({
  checkDeadline = require('../services/deadline').checkDeadline,
  createSubmission = require('../services/submissions').createSubmission,
  now = () => new Date(),
} = {}) {
  const router = express.Router();

  const assignmentRules = async (req) => ({
    allowedExtensions: req.assignment.allowed_extensions,
    maxFileSizeBytes: req.assignment.max_file_size_bytes,
  });

  router.post(
    '/:id/submissions',
    authenticate,
    requireEnrollment('assignment'),
    async (req, res, next) => {
      // Quizler dosyayla değil /api/assignments/:id/quiz/attempts ile teslim edilir
      if (req.assignment.kind === 'quiz') {
        throw new AppError(409, 'QUIZ_ASSIGNMENT', 'Bu ödev bir quiz; dosya yüklenemez');
      }
      await checkDeadline(pool, req.assignment.id, req.user.id, now());
      next();
    },
    lazyUploader(assignmentRules),
    async (req, res) => {
      const store = getFileStore();
      const saved = await store.save('submissions', req.file);

      const client = await pool.connect();
      let submission;
      let fileRow;
      try {
        await client.query('BEGIN');
        // Yükleme sürerken süre dolmuş olabilir; kararı kayıt anındaki sunucu saati verir
        const { isLate } = await checkDeadline(client, req.assignment.id, req.user.id, now());
        submission = await createSubmission(client, {
          assignmentId: req.assignment.id,
          studentId: req.user.id,
          isLate,
        });
        ({ rows: [fileRow] } = await client.query(
          `INSERT INTO submission_files (submission_id, stored_name, original_name, ext, size_bytes, checksum_sha256)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [submission.id, saved.storedName, saved.originalName, saved.ext, saved.sizeBytes, saved.checksum],
        ));
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        await store.remove('submissions', saved.storedName);
        throw err;
      } finally {
        client.release();
      }

      res.status(201).json({
        submission: {
          id: submission.id,
          assignmentId: req.assignment.id,
          version: submission.version,
          isLate: submission.isLate,
          submittedAt: iso(submission.submittedAt),
          file: formatFile(fileRow),
        },
      });
    },
  );

  return router;
}

module.exports = { createSubmissionRouter };
