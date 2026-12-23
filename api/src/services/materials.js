// Ders materyalleri ve konuları için ortak yardımcılar (routes/materials.js, ödevlerin konuya bağlanması).
const { z } = require('zod');
const { AppError } = require('../errors');
const { SUPPORTED_EXTENSIONS } = require('../files/signatures');

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

// Materyal dosyaları: yaygın ders dokümanı türleri (imzası doğrulanabilenler), en fazla 25 MB
const MATERIAL_EXTENSIONS = ['pdf', 'pptx', 'ppt', 'docx', 'doc', 'xlsx', 'xls', 'zip', 'png', 'jpg', 'jpeg', 'txt',
  'md', 'csv'].filter((e) => SUPPORTED_EXTENSIONS.includes(e));
const MATERIAL_FILE_RULES = Object.freeze({
  allowedExtensions: MATERIAL_EXTENSIONS,
  maxFileSizeBytes: 25 * 1024 * 1024,
});

// Yalnızca http/https bağlantıları (javascript:, data: vb. reddedilir)
const linkField = z.string().trim().max(2000, 'Bağlantı en fazla 2000 karakter olabilir')
  .refine((s) => {
    try {
      const u = new URL(s);
      return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
    } catch {
      return false;
    }
  }, 'Bağlantı http:// veya https:// ile başlayan geçerli bir adres olmalı');

const positionField = z.number().int('Sıra tam sayı olmalı').min(0, 'Sıra negatif olamaz');
const topicIdField = z.number().int('Konu kimliği tam sayı olmalı').positive('Konu kimliği pozitif olmalı').nullable();

const topicTitle = z.string().trim().min(1, 'Konu başlığı boş olamaz')
  .max(200, 'Konu başlığı en fazla 200 karakter olabilir');

const createTopicSchema = z.object({ title: topicTitle });
const updateTopicSchema = z.object({ title: topicTitle.optional(), position: positionField.optional() });

const materialFields = {
  title: z.string().trim().min(1, 'Başlık boş olamaz').max(200, 'Başlık en fazla 200 karakter olabilir'),
  description: z.string().trim().max(10000, 'Açıklama en fazla 10000 karakter olabilir'),
  links: z.array(linkField).max(20, 'En fazla 20 bağlantı eklenebilir'),
  topicId: topicIdField,
  isPublished: z.boolean(),
};

const createMaterialSchema = z.object({
  title: materialFields.title,
  description: materialFields.description.default(''),
  links: materialFields.links.default([]),
  topicId: materialFields.topicId.default(null),
  isPublished: materialFields.isPublished.default(false),
});

const updateMaterialSchema = z.object({ ...materialFields, position: positionField }).partial();

function formatTopic(row) {
  return { id: row.id, courseId: row.course_id, title: row.title, position: row.position, createdAt: iso(row.created_at) };
}

// Konu verildiyse aynı derse ait olmalı; değilse 400
async function assertTopicInCourse(db, topicId, courseId, path = 'topicId') {
  if (topicId === null || topicId === undefined) return;
  const { rowCount } = await db.query('SELECT 1 FROM course_topics WHERE id = $1 AND course_id = $2', [topicId, courseId]);
  if (rowCount === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
      { path, message: 'Konu bu derse ait değil' },
    ]);
  }
}

// Bir gruptaki (ör. dersin konuları) satırı istenen sıraya taşır ve grubu 0'dan yeniden numaralar.
// where: grubu seçen koşul ($1.. params), satırlar transaction içinde kilitlenir.
async function moveToPosition(client, table, where, params, id, index) {
  const { rows } = await client.query(
    `SELECT id FROM ${table} WHERE ${where} ORDER BY position, id FOR UPDATE`,
    params,
  );
  const ids = rows.map((r) => r.id).filter((x) => x !== id);
  ids.splice(Math.min(index, ids.length), 0, id);
  await client.query(
    `UPDATE ${table} t SET position = o.ord - 1
       FROM unnest($1::int[]) WITH ORDINALITY AS o(id, ord)
      WHERE t.id = o.id AND t.position <> o.ord - 1`,
    [ids],
  );
}

module.exports = {
  MATERIAL_FILE_RULES,
  createTopicSchema,
  updateTopicSchema,
  createMaterialSchema,
  updateMaterialSchema,
  topicIdField,
  formatTopic,
  assertTopicInCourse,
  moveToPosition,
};
