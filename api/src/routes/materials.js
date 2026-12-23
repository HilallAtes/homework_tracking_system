// Ders materyalleri ("Materyaller", Classroom'daki "Sınıf çalışmaları → Materyal" gibi).
// Konular: /api/courses/:id/topics ve /api/topics/:id
// Materyaller: /api/courses/:id/materials ve /api/materials/:id (dosya yükleme/silme dahil).
// Dosya indirme /api/files/materials/:fileId altındadır (files/routes.js).
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireCourseInstructor, validate } = require('../middleware');
const { notify } = require('../notifications/notify');
const { getFileStore, lazyUploader, formatFile } = require('../files');
const {
  MATERIAL_FILE_RULES,
  createTopicSchema,
  updateTopicSchema,
  createMaterialSchema,
  updateMaterialSchema,
  formatTopic,
  assertTopicInCourse,
  moveToPosition,
} = require('../services/materials');

const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const idString = z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number);
const idParamSchema = z.object({ id: idString });
const fileParamSchema = z.object({ id: idString, fileId: idString });

// Dersin eğitmeni ya da derse kayıtlı öğrenci mi? Değilse 403. Döner: eğitmen mi.
async function assertCourseMember(courseId, instructorId, user) {
  if (user.role === 'instructor' && instructorId === user.id) return true;
  if (user.role !== 'student') throw new AppError(403, 'FORBIDDEN', 'Bu dersin materyallerine erişim yetkiniz yok');
  const { rowCount } = await pool.query(
    'SELECT 1 FROM enrollments WHERE course_id = $1 AND student_id = $2',
    [courseId, user.id],
  );
  if (rowCount === 0) throw new AppError(403, 'FORBIDDEN', 'Bu derse kayıtlı değilsiniz');
  return false;
}

async function loadCourse(id) {
  const { rows: [course] } = await pool.query('SELECT id, code, instructor_id FROM courses WHERE id = $1', [id]);
  if (!course) throw new AppError(404, 'NOT_FOUND', 'Ders bulunamadı');
  return course;
}

// Öğrenci yalnızca yayındaki materyalleri, eğitmen hepsini ve açılma sayısını görür.
// $1: materyal koşulunun parametresi, $2: isteği yapan kullanıcı
const MATERIAL_SELECT = `
  SELECT m.*, u.full_name AS author_full_name,
         (SELECT COUNT(*)::int FROM material_views v
            JOIN enrollments e ON e.student_id = v.student_id AND e.course_id = m.course_id
           WHERE v.material_id = m.id) AS view_count,
         (SELECT v.first_viewed_at FROM material_views v
           WHERE v.material_id = m.id AND v.student_id = $2) AS my_viewed_at
  FROM course_materials m
  JOIN users u ON u.id = m.author_id
`;

async function filesByMaterial(ids) {
  const map = new Map(ids.map((id) => [id, []]));
  if (ids.length === 0) return map;
  const { rows } = await pool.query(
    'SELECT id, material_id, original_name, size_bytes FROM material_files WHERE material_id = ANY($1::int[]) ORDER BY id',
    [ids],
  );
  for (const r of rows) map.get(r.material_id).push(formatFile(r));
  return map;
}

function formatMaterial(row, files, { isInstructor, studentCount }) {
  const material = {
    id: row.id,
    courseId: row.course_id,
    topicId: row.topic_id,
    title: row.title,
    description: row.description,
    links: row.links,
    position: row.position,
    isPublished: row.is_published,
    publishedAt: iso(row.published_at),
    author: { id: row.author_id, fullName: row.author_full_name },
    files,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
  if (isInstructor) {
    material.viewCount = Number(row.view_count ?? 0);
    material.studentCount = studentCount;
  } else {
    material.viewedAt = iso(row.my_viewed_at ?? null);
  }
  return material;
}

async function countStudents(courseId) {
  const { rows: [r] } = await pool.query('SELECT COUNT(*)::int AS n FROM enrollments WHERE course_id = $1', [courseId]);
  return r.n;
}

async function loadFormatted(materialId, user, isInstructor) {
  const { rows: [row] } = await pool.query(`${MATERIAL_SELECT} WHERE m.id = $1`, [materialId, user.id]);
  const files = (await filesByMaterial([row.id])).get(row.id);
  const studentCount = isInstructor ? await countStudents(row.course_id) : undefined;
  return formatMaterial(row, files, { isInstructor, studentCount });
}

async function notifyPublished(courseId, courseCode, title) {
  const { rows: students } = await pool.query('SELECT student_id FROM enrollments WHERE course_id = $1', [courseId]);
  await notify(
    students.map((s) => s.student_id),
    'material_posted',
    `Yeni materyal (${courseCode}): ${title}`,
    courseId,
  );
}

// Yoldaki materyali dersiyle yükler ve erişimi denetler. Öğrenci taslak materyali göremez (404).
function loadMaterial({ instructorOnly = false } = {}) {
  return async (req, res, next) => {
    const { rows: [row] } = await pool.query(
      `SELECT m.*, c.instructor_id, c.code AS course_code
       FROM course_materials m JOIN courses c ON c.id = m.course_id
       WHERE m.id = $1`,
      [req.params.id],
    );
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Materyal bulunamadı');
    const isInstructor = await assertCourseMember(row.course_id, row.instructor_id, req.user);
    if (instructorOnly && !isInstructor) {
      throw new AppError(403, 'FORBIDDEN', 'Materyali yalnızca dersin eğitmeni değiştirebilir');
    }
    if (!isInstructor && !row.is_published) throw new AppError(404, 'NOT_FOUND', 'Materyal bulunamadı');
    req.material = row;
    req.isCourseInstructor = isInstructor;
    return next();
  };
}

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

/* ---------- /api/courses/:id/topics ve /api/courses/:id/materials ---------- */
const courseMaterialsRouter = express.Router();

courseMaterialsRouter.get('/:id/topics', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const course = await loadCourse(req.params.id);
  await assertCourseMember(course.id, course.instructor_id, req.user);
  const { rows } = await pool.query(
    'SELECT * FROM course_topics WHERE course_id = $1 ORDER BY position, id',
    [course.id],
  );
  res.status(200).json({ items: rows.map(formatTopic) });
});

// Yeni konu en sona eklenir
courseMaterialsRouter.post(
  '/:id/topics',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema, body: createTopicSchema }),
  async (req, res) => {
    const { rows: [row] } = await pool.query(
      `INSERT INTO course_topics (course_id, title, position)
       VALUES ($1, $2, (SELECT COALESCE(MAX(position) + 1, 0) FROM course_topics WHERE course_id = $1))
       RETURNING *`,
      [req.course.id, req.body.title],
    );
    res.status(201).json({ topic: formatTopic(row) });
  },
);

courseMaterialsRouter.get('/:id/materials', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const course = await loadCourse(req.params.id);
  const isInstructor = await assertCourseMember(course.id, course.instructor_id, req.user);
  const { rows } = await pool.query(
    `${MATERIAL_SELECT} WHERE m.course_id = $1 ${isInstructor ? '' : 'AND m.is_published'}
     ORDER BY m.position, m.id`,
    [course.id, req.user.id],
  );
  const files = await filesByMaterial(rows.map((r) => r.id));
  const studentCount = isInstructor ? await countStudents(course.id) : undefined;
  res.status(200).json({
    items: rows.map((r) => formatMaterial(r, files.get(r.id), { isInstructor, studentCount })),
  });
});

courseMaterialsRouter.post(
  '/:id/materials',
  authenticate,
  requireCourseInstructor('course'),
  validate({ params: idParamSchema, body: createMaterialSchema }),
  async (req, res) => {
    const b = req.body;
    await assertTopicInCourse(pool, b.topicId, req.course.id);
    const { rows: [row] } = await pool.query(
      `INSERT INTO course_materials
         (course_id, topic_id, author_id, title, description, links, is_published, published_at, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $7 THEN now() END,
               (SELECT COALESCE(MAX(position) + 1, 0) FROM course_materials
                 WHERE course_id = $1 AND topic_id IS NOT DISTINCT FROM $2))
       RETURNING id`,
      [req.course.id, b.topicId, req.user.id, b.title, b.description, b.links, b.isPublished],
    );
    if (b.isPublished) await notifyPublished(req.course.id, req.course.code, b.title);
    res.status(201).json({ material: await loadFormatted(row.id, req.user, true) });
  },
);

/* ---------- /api/topics/:id ---------- */
const topicsRouter = express.Router();

async function loadTopicAsInstructor(req) {
  const { rows: [topic] } = await pool.query(
    `SELECT t.*, c.instructor_id FROM course_topics t JOIN courses c ON c.id = t.course_id WHERE t.id = $1`,
    [req.params.id],
  );
  if (!topic) throw new AppError(404, 'NOT_FOUND', 'Konu bulunamadı');
  if (req.user.role !== 'instructor' || topic.instructor_id !== req.user.id) {
    throw new AppError(403, 'FORBIDDEN', 'Bu dersin eğitmeni değilsiniz');
  }
  return topic;
}

// Başlık değiştirme ve/veya sıraya taşıma (position: 0'dan başlayan hedef sıra)
topicsRouter.patch(
  '/:id',
  authenticate,
  validate({ params: idParamSchema, body: updateTopicSchema }),
  async (req, res) => {
    const topic = await loadTopicAsInstructor(req);
    const { title, position } = req.body;
    const row = await withTransaction(async (client) => {
      if (title !== undefined) await client.query('UPDATE course_topics SET title = $2 WHERE id = $1', [topic.id, title]);
      if (position !== undefined) {
        await moveToPosition(client, 'course_topics', 'course_id = $1', [topic.course_id], topic.id, position);
      }
      const { rows: [r] } = await client.query('SELECT * FROM course_topics WHERE id = $1', [topic.id]);
      return r;
    });
    res.status(200).json({ topic: formatTopic(row) });
  },
);

// Konu silinir; içindeki materyaller ve ödevler "Konusuz" kalır (ON DELETE SET NULL)
topicsRouter.delete('/:id', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  const topic = await loadTopicAsInstructor(req);
  await pool.query('DELETE FROM course_topics WHERE id = $1', [topic.id]);
  res.status(204).end();
});

/* ---------- /api/materials/:id ---------- */
const materialsRouter = express.Router();

// Öğrenci açınca "görüldü" kaydı yazılır (ilk açılış korunur)
async function markViewed(materialId, studentId) {
  await pool.query(
    `INSERT INTO material_views (material_id, student_id) VALUES ($1, $2)
     ON CONFLICT (material_id, student_id) DO UPDATE SET last_viewed_at = now()`,
    [materialId, studentId],
  );
}

materialsRouter.get('/:id', authenticate, validate({ params: idParamSchema }), loadMaterial(), async (req, res) => {
  if (!req.isCourseInstructor) await markViewed(req.material.id, req.user.id);
  res.status(200).json({ material: await loadFormatted(req.material.id, req.user, req.isCourseInstructor) });
});

materialsRouter.patch(
  '/:id',
  authenticate,
  validate({ params: idParamSchema, body: updateMaterialSchema }),
  loadMaterial({ instructorOnly: true }),
  async (req, res) => {
    const m = req.material;
    const b = req.body;
    if (b.topicId !== undefined) await assertTopicInCourse(pool, b.topicId, m.course_id);
    const topicChanged = b.topicId !== undefined && b.topicId !== m.topic_id;
    // Bildirim yalnızca ilk yayında gider; yayından kaldırıp yeniden yayınlamak tekrar bildirmez
    const firstPublish = b.isPublished === true && !m.is_published && m.published_at === null;

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE course_materials SET
           title = COALESCE($2, title),
           description = COALESCE($3, description),
           links = COALESCE($4, links),
           topic_id = CASE WHEN $5 THEN $6::int ELSE topic_id END,
           is_published = COALESCE($7, is_published),
           published_at = CASE WHEN $7 IS TRUE THEN COALESCE(published_at, now()) ELSE published_at END,
           updated_at = now()
         WHERE id = $1`,
        [m.id, b.title ?? null, b.description ?? null, b.links ?? null, b.topicId !== undefined, b.topicId ?? null,
          b.isPublished ?? null],
      );
      const topicId = b.topicId !== undefined ? b.topicId : m.topic_id;
      // Konusu değişen materyal (sıra verilmediyse) yeni konusunun sonuna gider
      const target = b.position ?? (topicChanged ? Number.MAX_SAFE_INTEGER : null);
      if (target !== null) {
        await moveToPosition(client, 'course_materials', 'course_id = $1 AND topic_id IS NOT DISTINCT FROM $2',
          [m.course_id, topicId], m.id, target);
      }
    });

    if (firstPublish) await notifyPublished(m.course_id, m.course_code, b.title ?? m.title);
    res.status(200).json({ material: await loadFormatted(m.id, req.user, true) });
  },
);

materialsRouter.delete(
  '/:id',
  authenticate,
  validate({ params: idParamSchema }),
  loadMaterial({ instructorOnly: true }),
  async (req, res) => {
    const { rows: files } = await pool.query(
      'DELETE FROM material_files WHERE material_id = $1 RETURNING stored_name',
      [req.material.id],
    );
    await pool.query('DELETE FROM course_materials WHERE id = $1', [req.material.id]);
    const store = getFileStore();
    await Promise.all(files.map((f) => store.remove('materials', f.stored_name).catch(() => {})));
    res.status(204).end();
  },
);

// Hangi öğrenci açtı? Derse kayıtlı tüm öğrenciler, açmayanlar viewedAt: null
materialsRouter.get(
  '/:id/views',
  authenticate,
  validate({ params: idParamSchema }),
  loadMaterial({ instructorOnly: true }),
  async (req, res) => {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.email, v.first_viewed_at, v.last_viewed_at
       FROM enrollments e
       JOIN users u ON u.id = e.student_id
       LEFT JOIN material_views v ON v.material_id = $2 AND v.student_id = e.student_id
       WHERE e.course_id = $1
       ORDER BY v.first_viewed_at IS NULL, u.full_name, u.id`,
      [req.material.course_id, req.material.id],
    );
    res.status(200).json({
      items: rows.map((r) => ({
        student: { id: r.id, fullName: r.full_name, email: r.email },
        viewedAt: iso(r.first_viewed_at),
        lastViewedAt: iso(r.last_viewed_at),
      })),
    });
  },
);

// Yetki kontrolü dosya okunmadan önce yapılır: yetkisiz isteğin dosyası diske hiç yazılmaz
materialsRouter.post(
  '/:id/files',
  authenticate,
  validate({ params: idParamSchema }),
  loadMaterial({ instructorOnly: true }),
  lazyUploader(async () => MATERIAL_FILE_RULES),
  async (req, res) => {
    const store = getFileStore();
    const saved = await store.save('materials', req.file);
    let row;
    try {
      ({ rows: [row] } = await pool.query(
        `INSERT INTO material_files
           (material_id, uploaded_by, stored_name, original_name, ext, size_bytes, checksum_sha256)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [req.material.id, req.user.id, saved.storedName, saved.originalName, saved.ext, saved.sizeBytes,
          saved.checksum],
      ));
    } catch (err) {
      await store.remove('materials', saved.storedName);
      throw err;
    }
    res.status(201).json({ file: formatFile(row) });
  },
);

materialsRouter.delete(
  '/:id/files/:fileId',
  authenticate,
  validate({ params: fileParamSchema }),
  loadMaterial({ instructorOnly: true }),
  async (req, res) => {
    const { rows: [file] } = await pool.query(
      'DELETE FROM material_files WHERE id = $1 AND material_id = $2 RETURNING stored_name',
      [req.params.fileId, req.material.id],
    );
    if (!file) throw new AppError(404, 'NOT_FOUND', 'Dosya bulunamadı');
    await getFileStore().remove('materials', file.stored_name).catch(() => {});
    res.status(204).end();
  },
);

module.exports = { courseMaterialsRouter, topicsRouter, materialsRouter, markViewed };
