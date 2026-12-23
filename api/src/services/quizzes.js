// Quiz / test: soru ve ayar doğrulaması, otomatik puanlama ve denemenin teslime dönüştürülmesi.
// Quiz, kind = 'quiz' olan bir ödevdir; gönderilen deneme normal bir teslim (dosyasız) ve not olur,
// böylece listeler, geç teslim kuralı, ortalama ve raporlar değişmeden çalışır.
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { checkDeadline } = require('./deadline');
const { createSubmission } = require('./submissions');
const { notifyGradePosted, round2 } = require('./grades');
const { cents } = require('./rubrics');

const QUESTION_TYPES = ['single', 'multiple', 'true_false', 'short_text'];
// Süre bitiminden sonra ağ gecikmesi için tanınan pay
const GRACE_MS = 30 * 1000;

const DEFAULT_SETTINGS = {
  timeLimitMinutes: null,
  maxAttempts: 1,
  shuffleQuestions: false,
  showCorrectAnswers: true,
  autoReturn: true,
};

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

const twoDecimals = (p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-6;

/* ---------- Doğrulama şemaları ---------- */

const settingsSchema = z.object({
  timeLimitMinutes: z.number().int('Süre tam sayı olmalı').min(1, 'Süre en az 1 dakika olmalı')
    .max(600, 'Süre en fazla 600 dakika olabilir').nullable(),
  maxAttempts: z.number().int('Deneme hakkı tam sayı olmalı').min(1, 'Deneme hakkı 1–10 olmalı')
    .max(10, 'Deneme hakkı 1–10 olmalı'),
  shuffleQuestions: z.boolean({ message: 'shuffleQuestions true/false olmalı' }),
  showCorrectAnswers: z.boolean({ message: 'showCorrectAnswers true/false olmalı' }),
  autoReturn: z.boolean({ message: 'autoReturn true/false olmalı' }),
}).partial();

const questionSchema = z.object({
  type: z.enum(QUESTION_TYPES, { message: 'Soru türü single, multiple, true_false ya da short_text olmalı' }),
  prompt: z.string({ message: 'Soru metni gerekli' }).trim().min(1, 'Soru metni boş olamaz')
    .max(2000, 'Soru metni en fazla 2000 karakter olabilir'),
  options: z.array(
    z.string({ message: 'Seçenek metin olmalı' }).trim().min(1, 'Seçenek boş olamaz').max(500, 'Seçenek en fazla 500 karakter olabilir'),
  ).max(10, 'En fazla 10 seçenek olabilir').default([]),
  correct: z.unknown().optional(),
  points: z.number({ message: 'Puan sayı olmalı' }).positive('Puan 0\'dan büyük olmalı')
    .max(1000, 'Puan en fazla 1000 olabilir').refine(twoDecimals, 'Puan en fazla 2 ondalık olabilir'),
}).superRefine((q, ctx) => {
  const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
  const n = q.options.length;
  const isIndex = (v) => Number.isInteger(v) && v >= 0 && v < n;
  if (q.type === 'single' || q.type === 'multiple') {
    if (n < 2) issue('options', 'En az 2 seçenek gerekli');
    if (q.type === 'single' && !isIndex(q.correct)) issue('correct', 'Doğru seçenek seçilmeli');
    if (q.type === 'multiple') {
      const ok = Array.isArray(q.correct) && q.correct.length > 0 && q.correct.every(isIndex)
        && new Set(q.correct).size === q.correct.length;
      if (!ok) issue('correct', 'En az bir doğru seçenek seçilmeli');
    }
  } else {
    if (n > 0) issue('options', 'Bu soru türünde seçenek olmaz');
    if (q.type === 'true_false' && typeof q.correct !== 'boolean') issue('correct', 'Doğru cevap Doğru ya da Yanlış olmalı');
    if (q.type === 'short_text' && q.correct != null && (typeof q.correct !== 'string' || q.correct.length > 2000)) {
      issue('correct', 'Örnek cevap en fazla 2000 karakterlik metin olmalı');
    }
  }
});

const quizBodySchema = z.object({
  settings: settingsSchema.optional(),
  questions: z.array(questionSchema, { message: 'questions dizi olmalı' }).max(100, 'En fazla 100 soru olabilir').optional(),
});

// Cevaplar: { "<soruId>": cevap }. Biçim soru türüne göre ayrıca denetlenir (validateAnswers).
const answersSchema = z.record(z.string().regex(/^[1-9]\d*$/, 'Soru kimliği geçersiz'), z.unknown(), {
  message: 'answers nesne olmalı',
});

const attemptParamsSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
  attemptId: z.string().regex(/^[1-9]\d*$/, 'Kimlik pozitif tam sayı olmalı').transform(Number),
});

const manualPointsSchema = z.object({
  scores: z.array(z.object({
    questionId: z.number().int('Soru kimliği tam sayı olmalı').positive('Soru kimliği pozitif olmalı'),
    // null: puanı kaldırır (soru yeniden "incelenecek" olur)
    points: z.number({ message: 'Puan sayı olmalı' }).min(0, 'Puan negatif olamaz')
      .refine(twoDecimals, 'Puan en fazla 2 ondalık olabilir').nullable(),
  }), { message: 'scores dizi olmalı' }).min(1, 'En az bir puan gönderilmeli').max(100),
  returnNow: z.boolean({ message: 'returnNow true/false olmalı' }).optional(),
});

/* ---------- Dönüşümler ---------- */

function formatSettings(row) {
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    timeLimitMinutes: row.time_limit_minutes,
    maxAttempts: row.max_attempts,
    shuffleQuestions: row.shuffle_questions,
    showCorrectAnswers: row.show_correct_answers,
    autoReturn: row.auto_return,
  };
}

// withCorrect: eğitmen ya da (izin varsa) notu geri verilmiş öğrenci
function formatQuestion(row, { withCorrect }) {
  const q = {
    id: row.id,
    position: row.position,
    type: row.type,
    prompt: row.prompt,
    options: row.options,
    points: Number(row.points),
  };
  if (withCorrect) q.correct = row.correct;
  return q;
}

async function loadSettings(db, assignmentId) {
  const { rows: [row] } = await db.query('SELECT * FROM quiz_settings WHERE assignment_id = $1', [assignmentId]);
  return formatSettings(row);
}

async function loadQuestions(db, assignmentId) {
  const { rows } = await db.query(
    'SELECT * FROM quiz_questions WHERE assignment_id = $1 ORDER BY position',
    [assignmentId],
  );
  return rows;
}

const totalPoints = (questions) => questions.reduce((s, q) => s + cents(q.points), 0) / 100;

/* ---------- Puanlama ---------- */

// Soru için otomatik puan; açık uçlu soruda null (eğitmen puanlar).
// Çoklu seçimde tam eşleşme gerekir (kısmi puan yok).
function scoreAnswer(q, answer) {
  const points = Number(q.points);
  switch (q.type) {
    case 'single':
      return answer === q.correct ? points : 0;
    case 'true_false':
      return answer === q.correct ? points : 0;
    case 'multiple': {
      if (!Array.isArray(answer) || answer.length !== q.correct.length) return 0;
      const want = new Set(q.correct);
      return answer.every((a) => want.has(a)) ? points : 0;
    }
    default:
      return null;
  }
}

function autoScore(questions, answers) {
  let total = 0;
  for (const q of questions) {
    const s = scoreAnswer(q, answers[String(q.id)]);
    if (s !== null) total += cents(s);
  }
  return total / 100;
}

const hasManualQuestions = (questions) => questions.some((q) => q.type === 'short_text');

// Puanlanmamış açık uçlu soru var mı
const needsReview = (questions, manual) => questions.some((q) => q.type === 'short_text' && manual[String(q.id)] == null);

const manualSum = (manual) => Object.values(manual).reduce((s, p) => s + (p == null ? 0 : cents(p)), 0) / 100;

// Cevap biçimini soru türüne göre denetler; bilinmeyen soru 400
function validateAnswers(questions, answers) {
  const byId = new Map(questions.map((q) => [String(q.id), q]));
  const details = [];
  for (const [key, value] of Object.entries(answers)) {
    const q = byId.get(key);
    const path = `answers.${key}`;
    if (!q) {
      details.push({ path, message: 'Soru bu quizde yok' });
      continue;
    }
    if (value === null) continue;
    const n = q.options.length;
    const isIndex = (v) => Number.isInteger(v) && v >= 0 && v < n;
    let ok;
    if (q.type === 'single') ok = isIndex(value);
    else if (q.type === 'multiple') ok = Array.isArray(value) && value.every(isIndex) && new Set(value).size === value.length;
    else if (q.type === 'true_false') ok = typeof value === 'boolean';
    else ok = typeof value === 'string' && value.length <= 5000;
    if (!ok) details.push({ path, message: 'Cevap bu soru türüne uygun değil' });
  }
  if (details.length > 0) throw new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', details);
}

/* ---------- Yayın kuralı ---------- */

// Quiz yayınlanırken en az bir soru olmalı ve soru puanlarının toplamı azami puana eşit olmalı.
async function assertQuizPublishable(db, assignment) {
  if (assignment.kind !== 'quiz') return;
  const questions = await loadQuestions(db, assignment.id);
  if (questions.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
      { path: 'quiz', message: 'Quizde en az bir soru olmalı' },
    ]);
  }
  const total = totalPoints(questions);
  if (cents(total) !== cents(assignment.max_points)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
      { path: 'quiz', message: `Soru puanlarının toplamı (${total}) azami puana (${assignment.max_points}) eşit olmalı` },
    ]);
  }
}

// Zamanlanmış yayın sorgusuna eklenen koşul: dosya ödevi ya da hazır quiz
const PUBLISHABLE_SQL = `(assignments.kind = 'file' OR (
  EXISTS (SELECT 1 FROM quiz_questions qq WHERE qq.assignment_id = assignments.id)
  AND (SELECT SUM(points) FROM quiz_questions qq WHERE qq.assignment_id = assignments.id) = assignments.max_points
))`;

/* ---------- Denemeler ---------- */

// Ödevin öğrenci için kapanış zamanı: (ek süreli) teslim tarihi + varsa geç teslim penceresi
async function closingTime(db, assignmentId, studentId) {
  const { rows: [r] } = await db.query(
    `SELECT COALESCE(e.new_due_at, a.due_at) AS due_at, a.late_policy, a.late_window_hours
       FROM assignments a
       LEFT JOIN extensions e ON e.assignment_id = a.id AND e.student_id = $2
      WHERE a.id = $1`,
    [assignmentId, studentId],
  );
  const windowMs = r.late_policy === 'penalty' ? r.late_window_hours * 3600 * 1000 : 0;
  return new Date(r.due_at.getTime() + windowMs);
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Denemeyi gönderir: teslim (dosyasız, yeni sürüm) açılır, objektif sorular puanlanır ve not
// yazılır. at: teslim zamanı (süre bitmişse süre bitimi). Transaction içinde (client) çağrılır.
// Döner: { submission, grade: { returned }, status }. Süre ödev için de dolmuşsa deneme teslimsiz
// kapanır (status 'expired').
async function finalizeAttempt(client, attempt, at) {
  let isLate;
  try {
    ({ isLate } = await checkDeadline(client, attempt.assignment_id, attempt.student_id, at));
  } catch (err) {
    // Süre dolduysa ya da ödev bu arada öğrenciden alındıysa (atama değişti) deneme teslimsiz kapanır
    if (err.code !== 'DEADLINE_PASSED' && err.code !== 'NOT_FOUND') throw err;
    await client.query('UPDATE quiz_attempts SET submitted_at = $2 WHERE id = $1', [attempt.id, at]);
    return { status: 'expired', submission: null, returned: false };
  }

  const { rows: [a] } = await client.query(
    `SELECT a.id, a.title, a.late_penalty_percent, c.instructor_id
       FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.id = $1`,
    [attempt.assignment_id],
  );
  const questions = await loadQuestions(client, attempt.assignment_id);
  const settings = await loadSettings(client, attempt.assignment_id);
  const auto = autoScore(questions, attempt.answers);

  const submission = await createSubmission(client, {
    assignmentId: attempt.assignment_id, studentId: attempt.student_id, isLate,
  });
  await client.query('UPDATE submissions SET submitted_at = $2 WHERE id = $1', [submission.id, at]);
  submission.submittedAt = at;
  await client.query(
    'UPDATE quiz_attempts SET submitted_at = $2, auto_points = $3, submission_id = $4 WHERE id = $1',
    [attempt.id, at, auto, submission.id],
  );

  // Açık uçlu soru yoksa ve "otomatik geri ver" açıksa not hemen öğrenciye açılır; aksi halde taslak
  const returnNow = settings.autoReturn && !hasManualQuestions(questions);
  const penaltyPercent = isLate ? a.late_penalty_percent : 0;
  await client.query(
    `INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by, returned_at, returned_by)
     VALUES ($1, $2::numeric, ROUND($2::numeric * $3 / 100, 2), $4,
             CASE WHEN $5::boolean THEN now() END, CASE WHEN $5::boolean THEN $4::int END)`,
    [submission.id, auto, penaltyPercent, a.instructor_id, returnNow],
  );
  return {
    status: 'submitted',
    submission,
    returned: returnNow,
    notice: { studentId: attempt.student_id, submissionId: submission.id, title: a.title },
  };
}

// Süresi (pay dahil) dolmuş açık denemeleri kayıtlı cevaplarla gönderir. studentId verilmezse
// ödevdeki tüm öğrenciler. Listeleme ve başlatma uçlarından önce çağrılır.
async function finalizeExpiredAttempts(assignmentId, studentId = null, now = new Date()) {
  const { rows } = await pool.query(
    `SELECT id FROM quiz_attempts
      WHERE assignment_id = $1 AND ($2::int IS NULL OR student_id = $2)
        AND submitted_at IS NULL AND expires_at < $3`,
    [assignmentId, studentId, new Date(now.getTime() - GRACE_MS)],
  );
  for (const { id } of rows) {
    const client = await pool.connect();
    let result = null;
    try {
      await client.query('BEGIN');
      const { rows: [attempt] } = await client.query(
        'SELECT * FROM quiz_attempts WHERE id = $1 AND submitted_at IS NULL FOR UPDATE',
        [id],
      );
      if (attempt) result = await finalizeAttempt(client, attempt, attempt.expires_at);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    if (result?.returned) await notifyGradePosted([result.notice]);
  }
}

// Denemenin durumu
function attemptStatus(row) {
  if (row.submitted_at == null) return 'in_progress';
  return row.submission_id == null ? 'expired' : 'submitted';
}

// Öğrenciye dönen açık deneme: sorular (doğru cevapsız) gösterim sırasıyla
function formatOpenAttempt(row, questions) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const ordered = row.question_order.map((id) => byId.get(id)).filter(Boolean);
  return {
    id: row.id,
    attemptNo: row.attempt_no,
    status: attemptStatus(row),
    startedAt: iso(row.started_at),
    expiresAt: iso(row.expires_at),
    answers: row.answers,
    questions: ordered.map((q) => formatQuestion(q, { withCorrect: false })),
  };
}

// Soru bazında sonuç (eğitmen ya da notu geri verilmiş öğrenci için)
function questionResults(questions, row, { withCorrect }) {
  return questions.map((q) => {
    const answer = row.answers[String(q.id)] ?? null;
    const manual = row.manual_points[String(q.id)];
    const auto = scoreAnswer(q, answer);
    return {
      ...formatQuestion(q, { withCorrect }),
      answer,
      awardedPoints: auto !== null ? auto : (manual ?? null),
      needsManual: q.type === 'short_text',
    };
  });
}

module.exports = {
  QUESTION_TYPES,
  GRACE_MS,
  DEFAULT_SETTINGS,
  quizBodySchema,
  answersSchema,
  attemptParamsSchema,
  manualPointsSchema,
  formatSettings,
  formatQuestion,
  loadSettings,
  loadQuestions,
  totalPoints,
  scoreAnswer,
  autoScore,
  needsReview,
  manualSum,
  hasManualQuestions,
  validateAnswers,
  assertQuizPublishable,
  PUBLISHABLE_SQL,
  closingTime,
  shuffle,
  finalizeAttempt,
  finalizeExpiredAttempts,
  attemptStatus,
  formatOpenAttempt,
  questionResults,
  round2,
};
