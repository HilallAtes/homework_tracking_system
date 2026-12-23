// Akran değerlendirmesi (Canvas "Peer reviews" / Moodle "Workshop"): ayarlar, dağıtım ve biçimlendirme.
// Biçimlendiricidir: akran puanları nota ve ortalamaya hiç girmez.
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { notify } = require('../notifications/notify');

const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const twoDecimals = (p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-6;

const settingsBodySchema = z.object({
  reviewsPerStudent: z.number({ message: 'Değerlendirme sayısı sayı olmalı' })
    .int('Değerlendirme sayısı tam sayı olmalı')
    .min(1, 'Değerlendirme sayısı 1–5 olmalı')
    .max(5, 'Değerlendirme sayısı 1–5 olmalı'),
  anonymous: z.boolean({ message: 'anonymous true/false olmalı' }).default(true),
  reviewDueAt: z.string({ message: 'Değerlendirme son tarihi gerekli' })
    .datetime({ offset: true, message: 'Geçerli bir ISO 8601 tarih olmalı' })
    .transform((s) => new Date(s)),
  useRubric: z.boolean({ message: 'useRubric true/false olmalı' }).default(false),
});

const reviewBodySchema = z.object({
  // Basit mod: 1–5 tam puan
  score: z.number({ message: 'Puan sayı olmalı' }).int('Puan tam sayı olmalı')
    .min(1, 'Puan 1–5 olmalı').max(5, 'Puan 1–5 olmalı')
    .optional(),
  comment: z.string({ message: 'Yorum metin olmalı' }).trim()
    .max(2000, 'Yorum en fazla 2000 karakter olabilir')
    .default(''),
  // Rubrik modu: her ölçüt için bir puan
  rubricScores: z.array(z.object({
    criterionId: z.number({ message: 'criterionId sayı olmalı' }).int().positive(),
    points: z.number({ message: 'Puan sayı olmalı' }).min(0, 'Puan negatif olamaz')
      .refine(twoDecimals, 'Puan en fazla 2 ondalık olabilir'),
    comment: z.string().trim().max(1000, 'Yorum en fazla 1000 karakter olabilir').default(''),
  })).max(50).optional(),
});

function formatSettings(row) {
  if (!row) return null;
  return {
    assignmentId: row.assignment_id,
    reviewsPerStudent: row.reviews_per_student,
    anonymous: row.anonymous,
    reviewDueAt: iso(row.review_due_at),
    useRubric: row.use_rubric,
    distributedAt: iso(row.distributed_at),
  };
}

// Akran değerlendirmesi yalnızca bireysel dosya ödevinde kullanılabilir
function isEligible(assignment) {
  return assignment.kind === 'file' && !assignment.is_group;
}

function assertEligible(assignment) {
  if (!isEligible(assignment)) {
    throw new AppError(
      409,
      'NOT_ELIGIBLE',
      'Akran değerlendirmesi yalnızca bireysel dosya ödevlerinde kullanılabilir (grup ödevi ve quiz olamaz)',
    );
  }
}

async function loadSettings(assignmentId, db = pool) {
  const { rows: [row] } = await db.query('SELECT * FROM peer_review_settings WHERE assignment_id = $1', [assignmentId]);
  return row || null;
}

// Ödevin rubrik ölçütleri (sıralı)
async function loadCriteria(assignmentId, db = pool) {
  const { rows } = await db.query(
    'SELECT id, title, description, max_points FROM rubric_criteria WHERE assignment_id = $1 ORDER BY position',
    [assignmentId],
  );
  return rows.map((r) => ({
    id: r.id, title: r.title, description: r.description, maxPoints: Number(r.max_points),
  }));
}

// Dağıtım: teslim yapan her öğrenciye (en fazla) N başka öğrencinin son teslimi atanır.
// Artımlıdır: var olan atamalar korunur, eksik kalanlar tamamlanır (geç teslim edenler için
// "Dağıt" yeniden çağrılabilir). Sıra (ödev, öğrenci) özetiyle belirlenen sabit bir karışımdır;
// her turda en az değerlendirilen teslim seçilir, eşitlikte karışık sıradaki en yakın sonraki
// öğrenci tercih edilir — ilk dağıtımda bu tam dengeli bir döngü verir (i → i+1 … i+N).
// auto: yalnızca henüz dağıtılmadıysa çalışır (teslim tarihi geçtikten sonraki ilk erişim).
// Döner: { created, reviewerIds } (yeni görev alan öğrenciler).
async function distribute(assignment, { auto = false } = {}) {
  const client = await pool.connect();
  let result;
  try {
    await client.query('BEGIN');
    const { rows: [settings] } = await client.query(
      'SELECT * FROM peer_review_settings WHERE assignment_id = $1 FOR UPDATE',
      [assignment.id],
    );
    if (!settings || (auto && settings.distributed_at)) {
      await client.query('ROLLBACK');
      return { created: 0, reviewerIds: [] };
    }

    // Derse kayıtlı, ödev atanmış öğrencilerin dosyalı son (bireysel) teslimleri
    const { rows: submitters } = await client.query(
      `SELECT * FROM (
         SELECT DISTINCT ON (s.student_id) s.id AS submission_id, s.student_id
           FROM submissions s
           JOIN submission_files f ON f.submission_id = s.id
           JOIN enrollments e ON e.course_id = $2 AND e.student_id = s.student_id
          WHERE s.assignment_id = $1 AND s.group_id IS NULL AND is_assigned_to($1, s.student_id)
          ORDER BY s.student_id, s.version DESC
       ) latest
       ORDER BY md5($1::text || ':' || latest.student_id::text), latest.student_id`,
      [assignment.id, assignment.course_id],
    );
    const { rows: existing } = await client.query(
      `SELECT pr.reviewer_id, s.student_id AS author_id
         FROM peer_review_assignments pr JOIN submissions s ON s.id = pr.submission_id
        WHERE pr.assignment_id = $1`,
      [assignment.id],
    );

    const n = submitters.length;
    const index = new Map(submitters.map((s, i) => [s.student_id, i]));
    const received = new Array(n).fill(0);
    const reviewed = submitters.map(() => new Set());
    for (const e of existing) {
      const ri = index.get(e.reviewer_id);
      const ai = index.get(e.author_id);
      if (ai !== undefined) received[ai] += 1;
      if (ri !== undefined) reviewed[ri].add(e.author_id);
    }

    const target = Math.min(settings.reviews_per_student, Math.max(n - 1, 0));
    const inserts = [];
    for (let round = 0; round < target; round += 1) {
      for (let i = 0; i < n; i += 1) {
        if (reviewed[i].size >= target) continue;
        let best = -1;
        for (let step = 1; step < n; step += 1) {
          const j = (i + step) % n;
          if (reviewed[i].has(submitters[j].student_id)) continue;
          if (best === -1 || received[j] < received[best]) best = j;
        }
        if (best === -1) continue;
        reviewed[i].add(submitters[best].student_id);
        received[best] += 1;
        inserts.push([submitters[i].student_id, submitters[best].submission_id]);
      }
    }

    let created = 0;
    const reviewerIds = new Set();
    if (inserts.length > 0) {
      const { rows } = await client.query(
        `INSERT INTO peer_review_assignments (assignment_id, reviewer_id, submission_id)
         SELECT $1, x.reviewer_id, x.submission_id
           FROM unnest($2::int[], $3::int[]) AS x (reviewer_id, submission_id)
         ON CONFLICT (reviewer_id, submission_id) DO NOTHING
         RETURNING reviewer_id`,
        [assignment.id, inserts.map((x) => x[0]), inserts.map((x) => x[1])],
      );
      created = rows.length;
      rows.forEach((r) => reviewerIds.add(r.reviewer_id));
    }
    await client.query('UPDATE peer_review_settings SET distributed_at = now() WHERE assignment_id = $1', [assignment.id]);
    await client.query('COMMIT');
    result = { created, reviewerIds: [...reviewerIds] };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  // Mevcut bildirim türü yeniden kullanılır (related_id → ödev id'si; bağlantı ödev sayfasına gider)
  if (result.reviewerIds.length > 0) {
    await notify(result.reviewerIds, 'assignment_published', `Akran değerlendirmesi: ${assignment.title}`, assignment.id);
  }
  return result;
}

// Teslim tarihi geçmiş ve henüz dağıtılmamışsa otomatik dağıtır. Güncel ayar satırını döner.
async function ensureDistributed(assignment, settings) {
  if (!settings || settings.distributed_at || !isEligible(assignment) || !assignment.is_published) return settings;
  if (new Date(assignment.due_at) > new Date()) return settings;
  await distribute(assignment, { auto: true });
  return loadSettings(assignment.id);
}

module.exports = {
  settingsBodySchema,
  reviewBodySchema,
  formatSettings,
  isEligible,
  assertEligible,
  loadSettings,
  loadCriteria,
  distribute,
  ensureDistributed,
};
