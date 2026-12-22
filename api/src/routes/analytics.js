// /api/assignments/:id/grade-stats ve /api/assignments/:id/similarity — yalnızca dersin eğitmeni.
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { authenticate, requireCourseInstructor, validate } = require('../middleware');
const { idParamSchema } = require('../services/assignments');
const { getAssignmentGradeStats } = require('../services/gradeStats');
const { extractText, compareAll } = require('../services/similarity');
const { getFileStore } = require('../files');

const router = express.Router();

router.get(
  '/:id/grade-stats',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    res.status(200).json(await getAssignmentGradeStats(pool, req.assignment));
  },
);

const similarityQuerySchema = z.object({
  threshold: z.coerce.number({ message: 'Eşik sayı olmalı' })
    .min(0.05, 'Eşik en az 0.05 olmalı')
    .max(1, 'Eşik en fazla 1 olabilir')
    .default(0.2),
});

const SKIP_REASONS = {
  UNSUPPORTED_TYPE: 'Bu dosya türünden metin çıkarılamıyor; yalnızca birebir kopya kontrol edildi',
  EXTRACTION_FAILED: 'Dosya okunamadı; yalnızca birebir kopya kontrol edildi',
  TOO_SHORT: 'Metin karşılaştırma için çok kısa; yalnızca birebir kopya kontrol edildi',
};

router.get(
  '/:id/similarity',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema, query: similarityQuerySchema }),
  async (req, res) => {
    const threshold = req.query.threshold ?? 0.2;
    // Her öğrencinin son teslim sürümü ve dosyası
    const { rows } = await pool.query(
      `SELECT u.id AS student_id, u.full_name, u.email,
              s.id AS submission_id, s.version,
              f.original_name, f.ext, f.stored_name, f.checksum_sha256
         FROM enrollments en
         JOIN users u ON u.id = en.student_id
         JOIN LATERAL (
           SELECT * FROM submissions
            WHERE assignment_id = $1 AND student_id = u.id
            ORDER BY version DESC LIMIT 1
         ) s ON TRUE
         JOIN submission_files f ON f.submission_id = s.id
        WHERE en.course_id = $2 AND is_assigned_to($1, en.student_id)
        ORDER BY u.full_name, u.id`,
      [req.assignment.id, req.assignment.course_id],
    );

    const store = getFileStore();
    const skipped = new Map();
    const entries = [];
    // Sırayla: büyük dosyalar aynı anda belleğe alınmasın
    for (const r of rows) {
      let text = null;
      try {
        text = await extractText(store.pathOf('submissions', r.stored_name), r.ext);
        if (text === null) skipped.set(r.student_id, 'UNSUPPORTED_TYPE');
      } catch {
        skipped.set(r.student_id, 'EXTRACTION_FAILED');
      }
      entries.push({ key: r.student_id, checksum: r.checksum_sha256, text });
    }

    const { pairs, tooShort } = compareAll(entries, { threshold });
    for (const key of tooShort) skipped.set(key, 'TOO_SHORT');

    const byStudent = new Map(rows.map((r) => [r.student_id, {
      student: { id: r.student_id, fullName: r.full_name, email: r.email },
      submissionId: r.submission_id,
      version: r.version,
      fileName: r.original_name,
    }]));

    res.status(200).json({
      assignmentId: req.assignment.id,
      threshold,
      submissionCount: rows.length,
      analyzedCount: rows.length - skipped.size,
      skipped: [...skipped].map(([key, code]) => ({ ...byStudent.get(key), reason: code, message: SKIP_REASONS[code] })),
      pairs: pairs.map(({ a, b, ...rest }) => ({ students: [byStudent.get(a), byStudent.get(b)], ...rest })),
    });
  },
);

module.exports = router;
