const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireRole, requireCourseInstructor, requireEnrollment, validate } = require('../middleware');
const { getCourseStats, buildGradebookCsv } = require('../services/reports');
const { getStudentAverage, getClassAverage, getStudentItems } = require('../services/average');
const {
  formatAssignment,
  formatStudentAssignment,
  STUDENT_ASSIGNMENT_SELECT,
  withAssignees,
  setAssignees,
  createAssignmentSchema,
  assertFuture,
  assertSchedule,
  validationError,
} = require('../services/assignments');
const { assertTopicInCourse } = require('../services/materials');

const router = express.Router();

// Karışması kolay 0/O ve 1/I karakterleri çıkarılmış 32 karakterlik alfabe
const JOIN_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const JOIN_CODE_LENGTH = 8;

function generateJoinCode() {
  let code = '';
  for (let i = 0; i < JOIN_CODE_LENGTH; i += 1) {
    code += JOIN_CODE_ALPHABET[crypto.randomInt(0, JOIN_CODE_ALPHABET.length)];
  }
  return code;
}

function formatCourse(row, user) {
  const course = {
    id: row.id,
    code: row.code,
    name: row.name,
    term: row.term,
    instructor: {
      id: row.instructor_id,
      fullName: row.instructor_full_name,
    },
  };

  if (user && (user.role === 'admin' || (user.role === 'instructor' && row.instructor_id === user.id))) {
    course.joinCode = row.join_code;
  }

  course.studentCount = Number(row.student_count ?? 0);
  course.createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at;
  return course;
}

const COURSE_SELECT_SQL = `
  SELECT
    c.id,
    c.code,
    c.name,
    c.term,
    c.instructor_id,
    u.full_name AS instructor_full_name,
    c.join_code,
    c.created_at,
    COUNT(e.id)::int AS student_count
  FROM courses c
  JOIN users u ON u.id = c.instructor_id
  LEFT JOIN enrollments e ON e.course_id = c.id
`;

const createCourseSchema = z.object({
  code: z.string().trim().min(1, 'Ders kodu boş olamaz').max(50, 'Ders kodu en fazla 50 karakter olabilir'),
  name: z.string().trim().min(1, 'Ders adı boş olamaz').max(200, 'Ders adı en fazla 200 karakter olabilir'),
  term: z.string().trim().min(1, 'Dönem boş olamaz').max(100, 'Dönem en fazla 100 karakter olabilir'),
});

const joinCourseSchema = z.object({
  joinCode: z.string().trim().min(1, 'Katılma kodu boş olamaz').transform((s) => s.toUpperCase()),
});

const idParamSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

router.get('/', authenticate, async (req, res) => {
  let queryText;
  let params = [];

  if (req.user.role === 'instructor') {
    queryText = `
      ${COURSE_SELECT_SQL}
      WHERE c.instructor_id = $1
      GROUP BY c.id, u.full_name
      ORDER BY c.created_at DESC, c.id DESC
    `;
    params = [req.user.id];
  } else if (req.user.role === 'student') {
    queryText = `
      ${COURSE_SELECT_SQL}
      WHERE EXISTS (
        SELECT 1 FROM enrollments en
        WHERE en.course_id = c.id AND en.student_id = $1
      )
      GROUP BY c.id, u.full_name
      ORDER BY c.created_at DESC, c.id DESC
    `;
    params = [req.user.id];
  } else {
    queryText = `
      ${COURSE_SELECT_SQL}
      GROUP BY c.id, u.full_name
      ORDER BY c.created_at DESC, c.id DESC
    `;
  }

  const { rows } = await pool.query(queryText, params);
  res.status(200).json({
    items: rows.map((row) => formatCourse(row, req.user)),
  });
});

router.post(
  '/',
  authenticate,
  requireRole('instructor'),
  validate({ body: createCourseSchema }),
  async (req, res) => {
    const { code, name, term } = req.body;

    let insertedRow;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const joinCode = generateJoinCode();
      try {
        const { rows } = await pool.query(
          `INSERT INTO courses (code, name, term, instructor_id, join_code)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, code, name, term, instructor_id, join_code, created_at`,
          [code, name, term, req.user.id, joinCode],
        );
        insertedRow = rows[0];
        break;
      } catch (err) {
        if (err && err.code === '23505' && attempt < 4) {
          continue;
        }
        throw err;
      }
    }

    const course = formatCourse(
      {
        ...insertedRow,
        instructor_full_name: req.user.fullName,
        student_count: 0,
      },
      req.user,
    );

    res.status(201).json({ course });
  },
);

router.post(
  '/join',
  authenticate,
  requireRole('student'),
  validate({ body: joinCourseSchema }),
  async (req, res) => {
    const { joinCode } = req.body;

    const { rows: foundRows } = await pool.query(
      'SELECT id FROM courses WHERE UPPER(join_code) = $1',
      [joinCode],
    );

    const target = foundRows[0];
    if (!target) {
      throw new AppError(404, 'INVALID_JOIN_CODE', 'Katılma koduna ait ders bulunamadı');
    }

    try {
      await pool.query(
        'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)',
        [target.id, req.user.id],
      );
    } catch (err) {
      if (err && err.code === '23505') {
        throw new AppError(409, 'ALREADY_ENROLLED', 'Bu derse zaten kayıtlısınız');
      }
      throw err;
    }

    const { rows: courseRows } = await pool.query(
      `
      ${COURSE_SELECT_SQL}
      WHERE c.id = $1
      GROUP BY c.id, u.full_name
      `,
      [target.id],
    );

    res.status(201).json({
      course: formatCourse(courseRows[0], req.user),
    });
  },
);

// Ders kataloğu: öğrenci tüm dersleri görür, kayıtlı olduklarını "enrolled" ile ayırt eder.
// Katılma kodu dönmez; kayıt POST /:id/enroll ile tek tıkla yapılır.
router.get('/catalog', authenticate, requireRole('student'), async (req, res) => {
  const { rows } = await pool.query(
    `
    ${COURSE_SELECT_SQL}
    GROUP BY c.id, u.full_name
    ORDER BY c.term DESC, c.code ASC, c.id ASC
    `,
  );
  const { rows: mine } = await pool.query(
    'SELECT course_id FROM enrollments WHERE student_id = $1',
    [req.user.id],
  );
  const enrolledIds = new Set(mine.map((r) => r.course_id));
  res.status(200).json({
    items: rows.map((row) => ({ ...formatCourse(row, req.user), enrolled: enrolledIds.has(row.id) })),
  });
});

router.post(
  '/:id/enroll',
  authenticate,
  requireRole('student'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const courseId = req.params.id;
    const { rowCount } = await pool.query('SELECT 1 FROM courses WHERE id = $1', [courseId]);
    if (rowCount === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');
    }

    try {
      await pool.query(
        'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)',
        [courseId, req.user.id],
      );
    } catch (err) {
      if (err && err.code === '23505') {
        throw new AppError(409, 'ALREADY_ENROLLED', 'Bu derse zaten kayıtlısınız');
      }
      throw err;
    }

    const { rows: courseRows } = await pool.query(
      `
      ${COURSE_SELECT_SQL}
      WHERE c.id = $1
      GROUP BY c.id, u.full_name
      `,
      [courseId],
    );

    res.status(201).json({ course: formatCourse(courseRows[0], req.user) });
  },
);

router.get('/:id', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const courseId = req.params.id;

  const { rows } = await pool.query(
    `
    ${COURSE_SELECT_SQL}
    WHERE c.id = $1
    GROUP BY c.id, u.full_name
    `,
    [courseId],
  );

  const courseRow = rows[0];
  if (!courseRow) {
    throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');
  }

  if (req.user.role === 'instructor') {
    if (courseRow.instructor_id !== req.user.id) {
      throw new AppError(403, 'FORBIDDEN', 'Bu derse erişim yetkiniz yok');
    }
  } else if (req.user.role === 'student') {
    const { rowCount } = await pool.query(
      'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
      [courseId, req.user.id],
    );
    if (rowCount === 0) {
      throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
    }
  } else if (req.user.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'Bu derse erişim yetkiniz yok');
  }

  res.status(200).json({
    course: formatCourse(courseRow, req.user),
  });
});

router.get(
  '/:id/students',
  authenticate,
  validate({ params: idParamSchema }),
  async (req, res) => {
    const courseId = req.params.id;

    const { rows: courseRows } = await pool.query(
      'SELECT id, instructor_id FROM courses WHERE id = $1',
      [courseId],
    );

    const course = courseRows[0];
    if (!course) {
      throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');
    }

    const isAllowed = req.user.role === 'admin'
      || (req.user.role === 'instructor' && course.instructor_id === req.user.id);

    if (!isAllowed) {
      throw new AppError(403, 'FORBIDDEN', 'Bu dersin öğrenci listesini görüntüleme yetkiniz yok');
    }

    const { rows: studentRows } = await pool.query(
      `SELECT u.id, u.full_name, u.email, e.enrolled_at
       FROM enrollments e
       JOIN users u ON u.id = e.student_id
       WHERE e.course_id = $1
       ORDER BY u.full_name ASC, u.id ASC`,
      [courseId],
    );

    res.status(200).json({
      items: studentRows.map((row) => ({
        id: row.id,
        fullName: row.full_name,
        email: row.email,
        enrolledAt: row.enrolled_at instanceof Date ? row.enrolled_at.toISOString() : row.enrolled_at,
      })),
    });
  },
);

// Öğrencinin dinamik ortalaması; her istekte VIEW'den hesaplanır
router.get(
  '/:id/my-average',
  authenticate,
  requireEnrollment('course'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const courseId = req.course.id;
    const [average, classAverage, items] = await Promise.all([
      getStudentAverage(pool, courseId, req.user.id),
      getClassAverage(pool, courseId),
      getStudentItems(pool, courseId, req.user.id),
    ]);
    res.status(200).json({ courseId, average, classAverage, items });
  },
);

// Ders istatistikleri: yalnızca dersin eğitmeni
router.get(
  '/:id/stats',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    res.status(200).json(await getCourseStats(pool, req.course.id));
  },
);

// Not çizelgesi CSV (Türkçe Excel: UTF-8 BOM, ';' ayırıcı, ',' ondalık)
router.get(
  '/:id/gradebook.csv',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const csv = await buildGradebookCsv(pool, req.course.id);
    const safeCode = String(req.course.code).replace(/[^A-Za-z0-9._-]/g, '_');
    res.status(200)
      .set('Content-Type', 'text/csv; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="${safeCode}-not-cizelgesi.csv"`)
      .send(csv);
  },
);

// Ödev listesi: eğitmen taslaklar dahil hepsini, öğrenci yalnızca yayındaki ve kendisine atanmış olanları görür
router.get('/:id/assignments', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const courseId = req.params.id;
  const { rows: [course] } = await pool.query('SELECT id, instructor_id FROM courses WHERE id = $1', [courseId]);
  if (!course) throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');

  if (req.user.role === 'instructor' && course.instructor_id === req.user.id) {
    const { rows } = await pool.query(
      'SELECT * FROM assignments WHERE course_id = $1 ORDER BY due_at ASC, id ASC',
      [courseId],
    );
    return res.status(200).json({ items: (await withAssignees(pool, rows)).map(formatAssignment) });
  }

  if (req.user.role !== 'student') throw new AppError(403, 'FORBIDDEN', 'Bu dersin ödevlerine erişim yetkiniz yok');
  const { rowCount } = await pool.query(
    'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
    [courseId, req.user.id],
  );
  if (rowCount === 0) throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');

  const { rows } = await pool.query(
    `${STUDENT_ASSIGNMENT_SELECT} WHERE a.course_id = $1 AND a.is_published AND is_assigned_to(a.id, $2)
      ORDER BY a.due_at ASC, a.id ASC`,
    [courseId, req.user.id],
  );
  res.status(200).json({ items: rows.map(formatStudentAssignment) });
});

// Ödev taslak olarak oluşur; yayınlama ayrı uçtan ya da scheduledPublishAt ile zamanlanmış işten yapılır
router.post(
  '/:id/assignments',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema, body: createAssignmentSchema }),
  async (req, res) => {
    const b = req.body;
    assertFuture(b.dueAt, 'dueAt');
    assertSchedule({ scheduledPublishAt: b.scheduledPublishAt, dueAt: b.dueAt, isPublished: false });
    if (b.kind === 'quiz' && b.isGroup) {
      throw validationError([{ path: 'isGroup', message: 'Quiz grup ödevi olamaz' }]);
    }
    await assertTopicInCourse(pool, b.topicId, req.course.id);
    const client = await pool.connect();
    let row;
    try {
      await client.query('BEGIN');
      ({ rows: [row] } = await client.query(
        `INSERT INTO assignments (
           course_id, title, description, due_at, weight, max_points, allowed_extensions,
           max_file_size_bytes, late_policy, late_window_hours, late_penalty_percent, missing_counts_as_zero,
           scheduled_publish_at, is_group, topic_id, kind
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING *`,
        [req.course.id, b.title, b.description, b.dueAt, b.weight, b.maxPoints, b.allowedExtensions,
          b.maxFileSizeBytes, b.latePolicy, b.lateWindowHours, b.latePenaltyPercent, b.missingCountsAsZero,
          b.scheduledPublishAt, b.isGroup, b.topicId, b.kind],
      ));
      // Seçili öğrencilere atama (boş/null: tüm sınıf)
      await setAssignees(client, row.id, req.course.id, b.assigneeIds);
      [row] = await withAssignees(client, [row]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    res.status(201).json({ assignment: formatAssignment(row) });
  },
);

module.exports = router;
