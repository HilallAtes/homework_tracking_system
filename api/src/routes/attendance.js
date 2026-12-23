// Yoklama ("Yoklama", Moodle Attendance / Teams ders katılımı gibi).
// Ders altındaki uçlar: /api/courses/:id/attendance/... ; oturum uçları: /api/attendance/sessions/:id
// Katılım oranı tanımı services/attendance.js başındadır. Yoklama notlara etki etmez.
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireCourseInstructor, requireEnrollment, validate } = require('../middleware');
const {
  MAX_FAILED_ATTEMPTS,
  generateCheckinCode,
  hashCode,
  codeMatches,
  createSessionSchema,
  updateSessionSchema,
  recordsSchema,
  openCheckinSchema,
  checkinSchema,
  emptyCounts,
  attendanceRate,
  formatSession,
  buildAttendanceCsv,
} = require('../services/attendance');
const { evaluateCourseBadges } = require('../services/badges');

const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const idString = z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number);
const idParamSchema = z.object({ id: idString });

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Oturumu dersiyle yükler; yalnızca dersin eğitmeni erişebilir
async function loadSessionAsInstructor(req, res, next) {
  const { rows: [row] } = await pool.query(
    `SELECT s.*, c.instructor_id, c.code AS course_code
       FROM attendance_sessions s JOIN courses c ON c.id = s.course_id
      WHERE s.id = $1`,
    [req.params.id],
  );
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Yoklama oturumu bulunamadı');
  if (req.user.role !== 'instructor' || row.instructor_id !== req.user.id) {
    throw new AppError(403, 'FORBIDDEN', 'Bu dersin eğitmeni değilsiniz');
  }
  req.attendanceSession = row;
  return next();
}

// Oturum ayrıntısı: derse kayıtlı tüm öğrenciler, işaretlenmemişlerde status null
async function sessionDetail(sessionRow) {
  const { rows } = await pool.query(
    `SELECT u.id, u.full_name, u.email, r.status, r.note, r.marked_at, r.marked_by
       FROM enrollments e
       JOIN users u ON u.id = e.student_id
       LEFT JOIN attendance_records r ON r.session_id = $2 AND r.student_id = e.student_id
      WHERE e.course_id = $1
      ORDER BY u.full_name, u.id`,
    [sessionRow.course_id, sessionRow.id],
  );
  return {
    ...formatSession(sessionRow),
    records: rows.map((r) => ({
      student: { id: r.id, fullName: r.full_name, email: r.email },
      status: r.status ?? null,
      note: r.note ?? '',
      markedAt: iso(r.marked_at ?? null),
      // Öğrenci kodla kendisi işaretlediyse true
      selfCheckin: r.marked_by === r.id,
    })),
  };
}

/* ---------- /api/courses/:id/attendance/... ---------- */
const courseAttendanceRouter = express.Router();

// Oturum listesi ve oturum başına sayılar (yalnızca derse hâlâ kayıtlı öğrenciler sayılır)
courseAttendanceRouter.get(
  '/:id/attendance/sessions',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const { rows } = await pool.query(
      `SELECT s.*,
              (SELECT COUNT(*)::int FROM enrollments e WHERE e.course_id = s.course_id) AS student_count,
              COUNT(r.id) FILTER (WHERE r.status = 'present')::int AS present,
              COUNT(r.id) FILTER (WHERE r.status = 'late')::int AS late,
              COUNT(r.id) FILTER (WHERE r.status = 'absent')::int AS absent,
              COUNT(r.id) FILTER (WHERE r.status = 'excused')::int AS excused
         FROM attendance_sessions s
         LEFT JOIN enrollments e ON e.course_id = s.course_id
         LEFT JOIN attendance_records r ON r.session_id = s.id AND r.student_id = e.student_id
        WHERE s.course_id = $1
        GROUP BY s.id
        ORDER BY s.starts_at DESC, s.id DESC`,
      [req.course.id],
    );
    res.status(200).json({
      items: rows.map((r) => {
        const counts = { present: r.present, late: r.late, absent: r.absent, excused: r.excused };
        const marked = r.present + r.late + r.absent + r.excused;
        return { ...formatSession(r), counts: { ...counts, unmarked: r.student_count - marked }, studentCount: r.student_count };
      }),
    });
  },
);

courseAttendanceRouter.post(
  '/:id/attendance/sessions',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema, body: createSessionSchema }),
  async (req, res) => {
    const { rows: [row] } = await pool.query(
      `INSERT INTO attendance_sessions (course_id, starts_at, title, created_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.course.id, req.body.startsAt, req.body.title, req.user.id],
    );
    res.status(201).json({ session: await sessionDetail(row) });
  },
);

// Öğrencinin kendi yoklama geçmişi ve katılım oranı
courseAttendanceRouter.get(
  '/:id/attendance/me',
  authenticate,
  requireEnrollment('course'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const now = new Date();
    const { rows } = await pool.query(
      `SELECT s.*, r.status, r.note, r.marked_at
         FROM attendance_sessions s
         LEFT JOIN attendance_records r ON r.session_id = s.id AND r.student_id = $2
        WHERE s.course_id = $1
        ORDER BY s.starts_at DESC, s.id DESC`,
      [req.course.id, req.user.id],
    );
    const counts = emptyCounts();
    let unmarked = 0;
    for (const r of rows) {
      if (new Date(r.starts_at) > now) continue;
      if (!r.status) unmarked += 1;
      counts[r.status ?? 'absent'] += 1;
    }
    res.status(200).json({
      courseId: req.course.id,
      summary: { ...counts, unmarked, rate: attendanceRate(counts) },
      // Kodla yoklaması şu an açık oturum var mı? (arayüz kod kutusunu gösterir)
      checkinOpen: rows.some((r) => formatSession(r, now).checkinOpen),
      items: rows.map((r) => ({
        session: formatSession(r, now),
        status: r.status ?? null,
        note: r.note ?? '',
        markedAt: iso(r.marked_at ?? null),
      })),
    });
  },
);

// Kodla yoklama: dersin açık oturumlarından birinin kodu girilir
courseAttendanceRouter.post(
  '/:id/attendance/check-in',
  authenticate,
  requireEnrollment('course'),
  validate({ params: idParamSchema, body: checkinSchema }),
  async (req, res) => {
    const studentId = req.user.id;
    const result = await withTransaction(async (client) => {
      // Açık oturumlar (süre veritabanı saatine göre); deneme sayaçları aynı anda kilitlenir
      const { rows: open } = await client.query(
        `SELECT s.*, COALESCE(a.failed_count, 0) AS failed_count
           FROM attendance_sessions s
           LEFT JOIN attendance_checkin_attempts a ON a.session_id = s.id AND a.student_id = $2
          WHERE s.course_id = $1 AND s.checkin_expires_at > now()
          ORDER BY s.starts_at DESC, s.id DESC
          FOR UPDATE OF s`,
        [req.course.id, studentId],
      );
      if (open.length === 0) {
        throw new AppError(409, 'CHECKIN_CLOSED', 'Bu derste şu anda açık bir yoklama yok');
      }
      const eligible = open.filter((s) => s.failed_count < MAX_FAILED_ATTEMPTS);
      if (eligible.length === 0) {
        throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Çok fazla yanlış deneme yaptınız; eğitmeninize başvurun');
      }

      const match = eligible.find((s) => codeMatches(req.body.code, s.checkin_code_hash));
      if (!match) {
        const { rows: counts } = await client.query(
          `INSERT INTO attendance_checkin_attempts (session_id, student_id, failed_count)
           SELECT unnest($1::int[]), $2, 1
           ON CONFLICT (session_id, student_id)
             DO UPDATE SET failed_count = attendance_checkin_attempts.failed_count + 1, updated_at = now()
           RETURNING failed_count`,
          [eligible.map((s) => s.id), studentId],
        );
        const remaining = Math.max(0, MAX_FAILED_ATTEMPTS - Math.min(...counts.map((c) => c.failed_count)));
        return { error: remaining };
      }

      // Eğitmenin verdiği Var/Geç/İzinli korunur; yalnızca kaydı olmayan ya da "Yok" olan öğrenci "Var" olur
      await client.query(
        `INSERT INTO attendance_records (session_id, student_id, status, marked_by)
         VALUES ($1, $2, 'present', $2)
         ON CONFLICT (session_id, student_id)
           DO UPDATE SET status = 'present', marked_by = $2, marked_at = now()
           WHERE attendance_records.status = 'absent'`,
        [match.id, studentId],
      );
      const { rows: [record] } = await client.query(
        'SELECT status, marked_at FROM attendance_records WHERE session_id = $1 AND student_id = $2',
        [match.id, studentId],
      );
      return { session: match, record };
    });

    // Yanlış deneme sayacı işlem içinde yazıldı; hata işlem dışında fırlatılır ki sayaç geri alınmasın
    if (result.error !== undefined) {
      throw new AppError(400, 'INVALID_CODE', 'Yoklama kodu hatalı ya da süresi dolmuş', [
        { path: 'code', message: `Kalan deneme hakkı: ${result.error}` },
      ]);
    }
    await evaluateCourseBadges(req.course.id, [studentId]);
    res.status(200).json({
      session: formatSession(result.session),
      status: result.record.status,
      markedAt: iso(result.record.marked_at),
    });
  },
);

// Yoklama raporu: öğrenci × oturum matrisi + katılım oranı
courseAttendanceRouter.get(
  '/:id/attendance/report.csv',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const csv = await buildAttendanceCsv(pool, req.course.id);
    const safeCode = String(req.course.code).replace(/[^A-Za-z0-9._-]/g, '_');
    res.status(200)
      .set('Content-Type', 'text/csv; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="${safeCode}-yoklama.csv"`)
      .send(csv);
  },
);

/* ---------- /api/attendance/sessions/:id ---------- */
const attendanceRouter = express.Router();

attendanceRouter.get(
  '/sessions/:id',
  authenticate,
  validate({ params: idParamSchema }),
  loadSessionAsInstructor,
  async (req, res) => {
    res.status(200).json({ session: await sessionDetail(req.attendanceSession) });
  },
);

attendanceRouter.patch(
  '/sessions/:id',
  authenticate,
  validate({ params: idParamSchema, body: updateSessionSchema }),
  loadSessionAsInstructor,
  async (req, res) => {
    const b = req.body;
    const { rows: [row] } = await pool.query(
      `UPDATE attendance_sessions SET
         starts_at = COALESCE($2, starts_at),
         title = COALESCE($3, title),
         checkin_expires_at = CASE WHEN $4 AND checkin_expires_at > now() THEN now() ELSE checkin_expires_at END,
         updated_at = now()
       WHERE id = $1 RETURNING *`,
      [req.attendanceSession.id, b.startsAt ?? null, b.title ?? null, b.closeCheckin === true],
    );
    res.status(200).json({ session: await sessionDetail(row) });
  },
);

attendanceRouter.delete(
  '/sessions/:id',
  authenticate,
  validate({ params: idParamSchema }),
  loadSessionAsInstructor,
  async (req, res) => {
    await pool.query('DELETE FROM attendance_sessions WHERE id = $1', [req.attendanceSession.id]);
    res.status(204).end();
  },
);

// Toplu işaretleme: verilen öğrencilerin kaydı oluşturulur ya da güncellenir
attendanceRouter.put(
  '/sessions/:id/records',
  authenticate,
  validate({ params: idParamSchema, body: recordsSchema }),
  loadSessionAsInstructor,
  async (req, res) => {
    const { records } = req.body;
    const ids = records.map((r) => r.studentId);
    if (new Set(ids).size !== ids.length) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
        { path: 'records', message: 'Aynı öğrenci birden fazla kez gönderildi' },
      ]);
    }
    const { rows: enrolled } = await pool.query(
      'SELECT student_id FROM enrollments WHERE course_id = $1 AND student_id = ANY($2::int[])',
      [req.attendanceSession.course_id, ids],
    );
    const enrolledSet = new Set(enrolled.map((e) => e.student_id));
    const notEnrolled = ids.filter((id) => !enrolledSet.has(id));
    if (notEnrolled.length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
        { path: 'records', message: `Derse kayıtlı olmayan öğrenci: ${notEnrolled.join(', ')}` },
      ]);
    }
    await pool.query(
      `INSERT INTO attendance_records (session_id, student_id, status, note, marked_by)
       SELECT $1, x.student_id, x.status, x.note, $5
         FROM unnest($2::int[], $3::text[], $4::text[]) AS x(student_id, status, note)
       ON CONFLICT (session_id, student_id)
         DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note,
                       marked_by = EXCLUDED.marked_by, marked_at = now()`,
      [req.attendanceSession.id, ids, records.map((r) => r.status), records.map((r) => r.note), req.user.id],
    );
    // "Düzenli Katılım" rozeti; hata fırlatmaz
    await evaluateCourseBadges(req.attendanceSession.course_id, ids);
    res.status(200).json({ session: await sessionDetail(req.attendanceSession) });
  },
);

// Kodla yoklamayı açar (ya da yeni kodla yeniden açar). Düz kod yalnızca bu yanıtta döner.
attendanceRouter.post(
  '/sessions/:id/open-checkin',
  authenticate,
  validate({ params: idParamSchema, body: openCheckinSchema }),
  loadSessionAsInstructor,
  async (req, res) => {
    const code = generateCheckinCode();
    const row = await withTransaction(async (client) => {
      const { rows: [r] } = await client.query(
        `UPDATE attendance_sessions
            SET checkin_code_hash = $2, checkin_expires_at = now() + make_interval(mins => $3), updated_at = now()
          WHERE id = $1 RETURNING *`,
        [req.attendanceSession.id, hashCode(code), req.body.minutes],
      );
      // Yeni kodla yanlış deneme sayaçları sıfırlanır
      await client.query('DELETE FROM attendance_checkin_attempts WHERE session_id = $1', [req.attendanceSession.id]);
      return r;
    });
    res.status(200).json({ code, expiresAt: iso(row.checkin_expires_at), session: formatSession(row) });
  },
);

module.exports = { courseAttendanceRouter, attendanceRouter };
