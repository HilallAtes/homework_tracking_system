// Yoklama hesapları: katılım oranı, kodla yoklama kodu ve yoklama raporu CSV'si.
//
// Katılım oranı = (Var + Geç) / (başlamış oturum sayısı − İzinli) × 100
//   - Yalnızca başlamış oturumlar (starts_at <= şimdi) sayılır; ileri tarihli oturum orana girmez.
//   - Başlamış bir oturumda kaydı olmayan (işaretlenmemiş) öğrenci "Yok" sayılır.
//   - İzinli oturum paydan çıkarılır. Payda 0 ise oran null'dır.
// Yoklama notlara/ortalamaya etki etmez.
const crypto = require('crypto');
const { z } = require('zod');
const { csvText, csvNumber } = require('./reports');

const STATUSES = ['present', 'late', 'absent', 'excused'];
const STATUS_LABELS_TR = { present: 'Var', late: 'Geç', absent: 'Yok', excused: 'İzinli' };

// Kodla yoklama: karışması kolay 0/O ve 1/I çıkarılmış alfabe, 6 karakter
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LENGTH = 6;
// Oturum + öğrenci başına en fazla yanlış deneme
const MAX_FAILED_ATTEMPTS = 5;

const round2 = (n) => Math.round(n * 100) / 100;
const iso = (d) => (d instanceof Date ? d.toISOString() : d);

function generateCheckinCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  return code;
}

// Kod büyük/küçük harf duyarsız karşılaştırılır; boşluklar yok sayılır
const normalizeCode = (code) => String(code).replace(/\s+/g, '').toUpperCase();
const hashCode = (code) => crypto.createHash('sha256').update(normalizeCode(code)).digest('hex');

function codeMatches(code, hash) {
  const a = Buffer.from(hashCode(code), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const isoDate = z.string().datetime({ offset: true, message: 'Geçerli bir ISO 8601 tarih olmalı' });
const titleSchema = z.string().trim().max(200, 'Başlık en fazla 200 karakter olabilir');

const createSessionSchema = z.object({
  startsAt: isoDate,
  title: titleSchema.optional().default(''),
});

const updateSessionSchema = z
  .object({
    startsAt: isoDate.optional(),
    title: titleSchema.optional(),
    // true: açık kodla yoklamayı hemen kapatır
    closeCheckin: z.literal(true).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: 'Değiştirilecek en az bir alan gönderin' });

const recordsSchema = z.object({
  records: z
    .array(
      z.object({
        studentId: z.number().int().positive(),
        status: z.enum(STATUSES, { message: 'Durum present, late, absent ya da excused olmalı' }),
        note: z.string().trim().max(500, 'Not en fazla 500 karakter olabilir').optional().default(''),
      }),
    )
    .min(1, 'En az bir kayıt gönderin')
    .max(1000),
});

const openCheckinSchema = z.object({
  minutes: z.number().int().min(1).max(240).optional().default(10),
});

const checkinSchema = z.object({
  code: z.string().trim().min(1, 'Kodu girin').max(20),
});

function emptyCounts() {
  return { present: 0, late: 0, absent: 0, excused: 0 };
}

// counts: { present, late, absent, excused } (işaretlenmemişler absent'e eklenmiş olmalı)
function attendanceRate(counts) {
  const denom = counts.present + counts.late + counts.absent;
  return denom === 0 ? null : round2(((counts.present + counts.late) * 100) / denom);
}

function formatSession(row, now = new Date()) {
  const checkinOpen = row.checkin_expires_at !== null && new Date(row.checkin_expires_at) > now;
  return {
    id: row.id,
    courseId: row.course_id,
    startsAt: iso(row.starts_at),
    title: row.title,
    checkinOpen,
    checkinExpiresAt: checkinOpen ? iso(row.checkin_expires_at) : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

// Dersin oturumları ve kayıtlı öğrencilerin kayıtları (başlamış oturumlar), öğrenci başına özet
async function loadCourseMatrix(db, courseId, now = new Date()) {
  const [{ rows: sessions }, { rows: students }, { rows: records }] = await Promise.all([
    db.query('SELECT * FROM attendance_sessions WHERE course_id = $1 ORDER BY starts_at, id', [courseId]),
    db.query(
      `SELECT u.id, u.full_name, u.email FROM enrollments e JOIN users u ON u.id = e.student_id
        WHERE e.course_id = $1 ORDER BY u.full_name, u.id`,
      [courseId],
    ),
    db.query(
      `SELECT r.session_id, r.student_id, r.status FROM attendance_records r
         JOIN attendance_sessions s ON s.id = r.session_id
        WHERE s.course_id = $1`,
      [courseId],
    ),
  ]);
  const byKey = new Map(records.map((r) => [`${r.session_id}:${r.student_id}`, r.status]));
  const started = sessions.filter((s) => new Date(s.starts_at) <= now);
  const summaries = students.map((st) => {
    const counts = emptyCounts();
    for (const s of started) counts[byKey.get(`${s.id}:${st.id}`) ?? 'absent'] += 1;
    return { student: st, counts, rate: attendanceRate(counts) };
  });
  return { sessions, students, byKey, summaries };
}

function sessionLabel(s) {
  const date = new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(s.starts_at));
  return s.title ? `${s.title} (${date})` : date;
}

// Öğrenci × oturum matrisi + katılım oranı (Türkçe Excel: UTF-8 BOM, ';' ayırıcı, ',' ondalık).
// İşaretlenmemiş hücre boş bırakılır (başlamış oturumda oranda "Yok" sayılır).
async function buildAttendanceCsv(db, courseId, now = new Date()) {
  const { sessions, byKey, summaries } = await loadCourseMatrix(db, courseId, now);
  const header = ['Ad Soyad', 'E-posta', ...sessions.map(sessionLabel), 'Var', 'Geç', 'Yok', 'İzinli', 'Katılım oranı (%)']
    .map(csvText)
    .join(';');
  const lines = summaries.map(({ student, counts, rate }) => [
    csvText(student.full_name),
    csvText(student.email),
    ...sessions.map((s) => csvText(STATUS_LABELS_TR[byKey.get(`${s.id}:${student.id}`)] ?? '')),
    counts.present,
    counts.late,
    counts.absent,
    counts.excused,
    csvNumber(rate),
  ].join(';'));
  return `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
}

module.exports = {
  STATUSES,
  STATUS_LABELS_TR,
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
  loadCourseMatrix,
  buildAttendanceCsv,
};
