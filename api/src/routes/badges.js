// Rozetler ("Rozetler"). Ders altındaki uçlar /api/courses/:id/badges, rozet uçları /api/badges.
// Sistem rozetleri otomatik verilir (services/badges.js); ders rozetlerini eğitmen tanımlar ve verir.
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireCourseInstructor, validate } = require('../middleware');
const { notify } = require('../notifications/notify');
const {
  RULES,
  createBadgeSchema,
  updateBadgeSchema,
  awardSchema,
  formatBadge,
  courseStats,
  awardFromStats,
  evaluateCourseBadges,
} = require('../services/badges');

const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const idString = z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number);
const idParamSchema = z.object({ id: idString });
const awardParamSchema = z.object({ id: idString, studentId: idString });

const validationError = (path, message) => new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
  { path, message },
]);

function formatAward(row) {
  return {
    student: { id: row.student_id, fullName: row.student_name },
    awardedAt: iso(row.awarded_at),
    awardedBy: row.awarded_by ? { id: row.awarded_by, fullName: row.awarded_by_name } : null,
    note: row.note,
  };
}

const AWARD_SELECT = `
  SELECT ub.*, su.full_name AS student_name, au.full_name AS awarded_by_name
    FROM user_badges ub
    JOIN users su ON su.id = ub.student_id
    LEFT JOIN users au ON au.id = ub.awarded_by
`;

// Dersin eğitmeni ya da derse kayıtlı öğrenci mi? Değilse 403. Döner: eğitmen mi.
async function assertCourseMember(course, user) {
  if (user.role === 'instructor' && course.instructor_id === user.id) return true;
  if (user.role !== 'student') throw new AppError(403, 'FORBIDDEN', 'Bu dersin rozetlerine erişim yetkiniz yok');
  const { rowCount } = await pool.query(
    'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
    [course.id, user.id],
  );
  if (rowCount === 0) throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
  return false;
}

// Yoldaki ders rozetini yükler; yalnızca dersin eğitmeni. Sistem rozetleri değiştirilemez/elle verilemez.
async function loadCourseBadgeAsInstructor(req, res, next) {
  const { rows: [row] } = await pool.query(
    `SELECT b.*, c.instructor_id, c.code AS course_code
       FROM badges b LEFT JOIN courses c ON c.id = b.course_id
      WHERE b.id = $1`,
    [req.params.id],
  );
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Rozet bulunamadı');
  if (row.course_id === null) {
    throw new AppError(403, 'SYSTEM_BADGE', 'Sistem rozetleri otomatik verilir; değiştirilemez');
  }
  if (req.user.role !== 'instructor' || row.instructor_id !== req.user.id) {
    throw new AppError(403, 'FORBIDDEN', 'Bu dersin eğitmeni değilsiniz');
  }
  req.badge = row;
  return next();
}

/* ---------- /api/courses/:id/badges ---------- */
const courseBadgesRouter = express.Router();

// Dersin rozetleri: sistem rozeti tanımları + ders rozetleri. Eğitmen tüm verilenleri görür,
// öğrenci yalnızca kendisininkileri.
courseBadgesRouter.get(
  '/:id/badges',
  authenticate,
  validate({ params: idParamSchema }),
  async (req, res) => {
    const { rows: [course] } = await pool.query('SELECT id, instructor_id FROM courses WHERE id = $1', [req.params.id]);
    if (!course) throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');
    const isInstructor = await assertCourseMember(course, req.user);

    const { rows: badges } = await pool.query(
      `SELECT * FROM badges WHERE course_id IS NULL OR course_id = $1
        ORDER BY (course_id IS NULL) DESC, id`,
      [course.id],
    );
    const { rows: awards } = await pool.query(
      `${AWARD_SELECT}
        WHERE ub.course_id = $1 AND ($2::int IS NULL OR ub.student_id = $2)
          AND ub.student_id IN (SELECT student_id FROM enrollments WHERE course_id = $1)
        ORDER BY ub.awarded_at, ub.id`,
      [course.id, isInstructor ? null : req.user.id],
    );
    res.status(200).json({
      items: badges.map((b) => {
        const list = awards.filter((a) => a.badge_id === b.id).map(formatAward);
        return { ...formatBadge(b), awardCount: list.length, awards: list };
      }),
    });
  },
);

courseBadgesRouter.post(
  '/:id/badges',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema, body: createBadgeSchema }),
  async (req, res) => {
    const b = req.body;
    const { rows: [row] } = await pool.query(
      `INSERT INTO badges (course_id, name, description, icon, color, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [req.course.id, b.name, b.description, b.icon, b.color, req.user.id],
    );
    res.status(201).json({ badge: formatBadge(row) });
  },
);

// Sistem rozetlerini dersin tüm öğrencileri için yeniden hesaplar (geriye dönük doldurma)
courseBadgesRouter.post(
  '/:id/badges/recompute',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const awarded = await evaluateCourseBadges(req.course.id);
    res.status(200).json({ awarded });
  },
);

/* ---------- /api/badges ---------- */
const badgesRouter = express.Router();

// Öğrencinin rozetleri: kazanılanlar (tüm dersler) + kazanılmamış sistem rozetleri ve en yakın
// olduğu dersteki ilerleme. Açılışta kayıtlı derslerin sistem rozetleri de hesaplanır.
badgesRouter.get(
  '/me',
  authenticate,
  async (req, res) => {
    if (req.user.role !== 'student') throw new AppError(403, 'FORBIDDEN', 'Rozetler yalnızca öğrenciler içindir');
    const studentId = req.user.id;

    const { rows: courses } = await pool.query(
      `SELECT c.id, c.code, c.name FROM enrollments e JOIN courses c ON c.id = e.course_id
        WHERE e.student_id = $1 ORDER BY c.code, c.id`,
      [studentId],
    );
    const progressByCourse = [];
    for (const c of courses) {
      const stats = await courseStats(pool, c.id, [studentId]);
      await awardFromStats(pool, c.id, stats);
      const s = stats.get(studentId);
      if (s) progressByCourse.push({ course: c, stats: s });
    }

    const { rows: earnedRows } = await pool.query(
      `SELECT ub.*, au.full_name AS awarded_by_name,
              b.id AS b_id, b.course_id AS b_course_id, b.code, b.name, b.description, b.icon, b.color,
              b.created_at AS b_created_at, c.code AS course_code, c.name AS course_name
         FROM user_badges ub
         JOIN badges b ON b.id = ub.badge_id
         LEFT JOIN courses c ON c.id = ub.course_id
         LEFT JOIN users au ON au.id = ub.awarded_by
        WHERE ub.student_id = $1
        ORDER BY ub.awarded_at DESC, ub.id DESC`,
      [studentId],
    );
    const earned = earnedRows.map((r) => ({
      badge: formatBadge({
        id: r.b_id, course_id: r.b_course_id, code: r.code, name: r.name, description: r.description,
        icon: r.icon, color: r.color, created_at: r.b_created_at,
      }),
      course: r.course_id ? { id: r.course_id, code: r.course_code, name: r.course_name } : null,
      awardedAt: iso(r.awarded_at),
      awardedBy: r.awarded_by ? { id: r.awarded_by, fullName: r.awarded_by_name } : null,
      note: r.note,
    }));

    const earnedSystemIds = new Set(earned.filter((e) => e.badge.isSystem).map((e) => e.badge.id));
    const { rows: systemBadges } = await pool.query('SELECT * FROM badges WHERE course_id IS NULL ORDER BY id');
    const locked = systemBadges
      .filter((b) => !earnedSystemIds.has(b.id))
      .map((b) => {
        const rule = RULES[b.code];
        let best = null;
        for (const p of progressByCourse) {
          const r = rule ? rule(p.stats) : null;
          if (r && (!best || r.current / r.target > best.current / best.target)) best = { ...r, course: p.course };
        }
        return {
          badge: formatBadge(b),
          progress: best
            ? { current: best.current, target: best.target, hint: best.hint, course: best.course }
            : null,
        };
      });

    res.status(200).json({ earned, locked });
  },
);

badgesRouter.patch(
  '/:id',
  authenticate,
  validate({ params: idParamSchema, body: updateBadgeSchema }),
  loadCourseBadgeAsInstructor,
  async (req, res) => {
    const b = req.body;
    const { rows: [row] } = await pool.query(
      `UPDATE badges SET
         name = COALESCE($2, name),
         description = COALESCE($3, description),
         icon = COALESCE($4, icon),
         color = COALESCE($5, color)
       WHERE id = $1 RETURNING *`,
      [req.badge.id, b.name ?? null, b.description ?? null, b.icon ?? null, b.color ?? null],
    );
    res.status(200).json({ badge: formatBadge(row) });
  },
);

badgesRouter.delete(
  '/:id',
  authenticate,
  validate({ params: idParamSchema }),
  loadCourseBadgeAsInstructor,
  async (req, res) => {
    await pool.query('DELETE FROM badges WHERE id = $1', [req.badge.id]);
    res.status(204).end();
  },
);

// Ders rozetini öğrencilere verir. Zaten sahip olanlar atlanır (notları değişmez).
badgesRouter.post(
  '/:id/award',
  authenticate,
  validate({ params: idParamSchema, body: awardSchema }),
  loadCourseBadgeAsInstructor,
  async (req, res) => {
    const ids = [...new Set(req.body.studentIds)];
    const { rows: enrolled } = await pool.query(
      'SELECT student_id FROM enrollments WHERE course_id = $1 AND student_id = ANY($2::int[])',
      [req.badge.course_id, ids],
    );
    const enrolledSet = new Set(enrolled.map((e) => e.student_id));
    const notEnrolled = ids.filter((id) => !enrolledSet.has(id));
    if (notEnrolled.length > 0) {
      throw validationError('studentIds', `Derse kayıtlı olmayan öğrenci: ${notEnrolled.join(', ')}`);
    }
    const { rows } = await pool.query(
      `INSERT INTO user_badges (badge_id, student_id, course_id, awarded_by, note)
       SELECT $1, unnest($2::int[]), $3, $4, $5
       ON CONFLICT DO NOTHING
       RETURNING student_id`,
      [req.badge.id, ids, req.badge.course_id, req.user.id, req.body.note],
    );
    const awarded = rows.map((r) => r.student_id).sort((a, b) => a - b);
    // Bildirim kayıttan sonra gider; hata fırlatmaz. related_id → ders id'si
    await notify(awarded, 'badge_awarded', `Yeni rozet: ${req.badge.name} (${req.badge.course_code})`, req.badge.course_id);

    const awardedSet = new Set(awarded);
    const { rows: awards } = await pool.query(
      `${AWARD_SELECT} WHERE ub.badge_id = $1 ORDER BY ub.awarded_at, ub.id`,
      [req.badge.id],
    );
    res.status(200).json({
      awardedStudentIds: awarded,
      alreadyAwardedStudentIds: ids.filter((id) => !awardedSet.has(id)).sort((a, b) => a - b),
      awards: awards.map(formatAward),
    });
  },
);

// Ders rozetini öğrenciden geri alır
badgesRouter.delete(
  '/:id/award/:studentId',
  authenticate,
  validate({ params: awardParamSchema }),
  loadCourseBadgeAsInstructor,
  async (req, res) => {
    const { rowCount } = await pool.query(
      'DELETE FROM user_badges WHERE badge_id = $1 AND student_id = $2',
      [req.badge.id, req.params.studentId],
    );
    if (rowCount === 0) throw new AppError(404, 'NOT_FOUND', 'Öğrencide bu rozet yok');
    res.status(204).end();
  },
);

module.exports = { courseBadgesRouter, badgesRouter };
