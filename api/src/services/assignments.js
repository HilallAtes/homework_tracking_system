// Ödev nesnesi dönüşümü ve doğrulama şemaları (#16). Kurallar DB CHECK kısıtlarıyla aynıdır.
const { z } = require('zod');
const { AppError } = require('../errors');

const MAX_FILE_SIZE = 52428800; // 50 MB (Nginx gövde limiti)

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

// assignments satırı → docs/api.md "Assignment" nesnesi
function formatAssignment(row) {
  return {
    id: row.id,
    courseId: row.course_id,
    title: row.title,
    description: row.description,
    dueAt: iso(row.due_at),
    weight: row.weight,
    maxPoints: row.max_points,
    allowedExtensions: row.allowed_extensions,
    maxFileSizeBytes: row.max_file_size_bytes,
    latePolicy: row.late_policy,
    lateWindowHours: row.late_window_hours,
    latePenaltyPercent: row.late_penalty_percent,
    missingCountsAsZero: row.missing_counts_as_zero,
    isPublished: row.is_published,
    publishedAt: iso(row.published_at),
    scheduledPublishAt: iso(row.scheduled_publish_at ?? null),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

// Öğrenciye dönen ödev: effectiveDueAt ve myStatus eklenir.
// Sorgu `effective_due_at` ve `latest_submission_late` (null = teslim yok) kolonlarını getirmelidir.
function formatStudentAssignment(row) {
  let myStatus = 'missing';
  if (row.latest_submission_late === true) myStatus = 'late';
  else if (row.latest_submission_late === false) myStatus = 'submitted';
  // Zamanlanmış yayın yalnızca eğitmene gösterilir (öğrenci zaten yalnızca yayındakileri görür)
  const assignment = formatAssignment(row);
  delete assignment.scheduledPublishAt;
  return {
    ...assignment,
    effectiveDueAt: iso(row.effective_due_at),
    myStatus,
  };
}

// Öğrencinin ödev satırlarını getiren ortak SELECT (ek süre ve son sürüm durumu ile)
const STUDENT_ASSIGNMENT_SELECT = `
  SELECT a.*,
         COALESCE(e.new_due_at, a.due_at) AS effective_due_at,
         s.is_late AS latest_submission_late
    FROM assignments a
    LEFT JOIN extensions e ON e.assignment_id = a.id AND e.student_id = $2
    LEFT JOIN LATERAL (
      SELECT is_late FROM submissions
       WHERE assignment_id = a.id AND student_id = $2
       ORDER BY version DESC LIMIT 1
    ) s ON TRUE
`;

// Alanlar arası kurallar (geç teslim politikası). Birleşik (mevcut + yeni) değerlerle çağrılır.
function lateRuleIssues(v) {
  const issues = [];
  if (v.latePolicy === 'closed') {
    if (v.lateWindowHours !== 0) {
      issues.push({ path: 'lateWindowHours', message: 'Süre geçince kapanan ödevde geç teslim penceresi 0 olmalı' });
    }
    if (v.latePenaltyPercent !== 0) {
      issues.push({ path: 'latePenaltyPercent', message: 'Süre geçince kapanan ödevde geç teslim cezası 0 olmalı' });
    }
  } else if (v.lateWindowHours <= 0) {
    issues.push({ path: 'lateWindowHours', message: 'Geç teslim kabul eden ödevde pencere 0\'dan büyük olmalı' });
  }
  return issues;
}

const dateField = z.string().datetime({ offset: true, message: 'Geçerli bir ISO 8601 tarih olmalı' })
  .transform((s) => new Date(s));

const fields = {
  title: z.string().trim().min(1, 'Başlık boş olamaz').max(200, 'Başlık en fazla 200 karakter olabilir'),
  description: z.string(),
  dueAt: dateField,
  weight: z.number().int('Ağırlık tam sayı olmalı').positive('Ağırlık 0\'dan büyük olmalı'),
  maxPoints: z.number().int('Azami puan tam sayı olmalı').positive('Azami puan 0\'dan büyük olmalı'),
  allowedExtensions: z.array(z.string().regex(/^[a-z0-9]{1,10}$/, 'Uzantı noktasız ve küçük harfli olmalı'))
    .min(1, 'En az bir uzantı gerekli'),
  maxFileSizeBytes: z.number().int('Boyut tam sayı olmalı')
    .positive('Boyut 0\'dan büyük olmalı')
    .max(MAX_FILE_SIZE, 'Boyut en fazla 50 MB olabilir'),
  latePolicy: z.enum(['closed', 'penalty'], { message: 'latePolicy closed veya penalty olmalı' }),
  lateWindowHours: z.number().int('Pencere tam sayı olmalı').min(0, 'Pencere negatif olamaz'),
  latePenaltyPercent: z.number().int('Ceza tam sayı olmalı')
    .min(0, 'Ceza 0–100 olmalı').max(100, 'Ceza 0–100 olmalı'),
  missingCountsAsZero: z.boolean(),
  // null: zamanlanmış yayını kaldırır
  scheduledPublishAt: dateField.nullable(),
};

const createAssignmentSchema = z.object({
  title: fields.title,
  description: fields.description.default(''),
  dueAt: fields.dueAt,
  weight: fields.weight.default(20),
  maxPoints: fields.maxPoints.default(100),
  allowedExtensions: fields.allowedExtensions.default(['pdf']),
  maxFileSizeBytes: fields.maxFileSizeBytes.default(10485760),
  latePolicy: fields.latePolicy.default('closed'),
  lateWindowHours: fields.lateWindowHours.default(0),
  latePenaltyPercent: fields.latePenaltyPercent.default(0),
  missingCountsAsZero: fields.missingCountsAsZero.default(true),
  scheduledPublishAt: fields.scheduledPublishAt.default(null),
}).superRefine((v, ctx) => {
  for (const issue of lateRuleIssues(v)) ctx.addIssue({ code: 'custom', path: [issue.path], message: issue.message });
});

const updateAssignmentSchema = z.object(fields).partial();

const extensionSchema = z.object({
  studentId: z.number().int('studentId tam sayı olmalı').positive('studentId pozitif olmalı'),
  newDueAt: dateField,
});

// Ödevi kopyalama (POST /api/assignments/:id/duplicate). Gönderilmeyen alan kaynaktan alınır.
const duplicateAssignmentSchema = z.object({
  courseId: z.number().int('courseId tam sayı olmalı').positive('courseId pozitif olmalı').optional(),
  dueAt: fields.dueAt.optional(),
  title: fields.title.optional(),
}).default({});

const idParamSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

function validationError(details) {
  return new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', details);
}

// Sunucu saatine göre gelecekte olmalı
function assertFuture(date, path, now = new Date()) {
  if (date <= now) throw validationError([{ path, message: 'Tarih gelecekte olmalı' }]);
}

// Zamanlanmış yayın kuralları: yalnızca taslakta, gelecekte ve teslim tarihinden önce.
// scheduledPublishAt / dueAt: birleşik (mevcut + yeni) değerler; isPublished: ödevin şu anki durumu.
function assertSchedule({ scheduledPublishAt, dueAt, isPublished }, now = new Date()) {
  if (scheduledPublishAt == null) return;
  if (isPublished) throw new AppError(409, 'ALREADY_PUBLISHED', 'Yayındaki ödeve yayın zamanı verilemez');
  assertFuture(scheduledPublishAt, 'scheduledPublishAt', now);
  if (scheduledPublishAt >= dueAt) {
    throw validationError([{ path: 'scheduledPublishAt', message: 'Yayın zamanı teslim tarihinden önce olmalı' }]);
  }
}

module.exports = {
  formatAssignment,
  formatStudentAssignment,
  STUDENT_ASSIGNMENT_SELECT,
  lateRuleIssues,
  createAssignmentSchema,
  updateAssignmentSchema,
  extensionSchema,
  duplicateAssignmentSchema,
  idParamSchema,
  validationError,
  assertFuture,
  assertSchedule,
};
