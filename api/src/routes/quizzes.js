// /api/assignments/:id/quiz — quiz düzenleyici, öğrenci denemeleri ve açık uçlu soruların puanlanması.
// Quiz, kind = 'quiz' olan ödevdir; dosya ödevlerinde bu uçlar 409 NOT_A_QUIZ döner.
const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, requireCourseInstructor, requireEnrollment, validate } = require('../middleware');
const { idParamSchema } = require('../services/assignments');
const { checkDeadline } = require('../services/deadline');
const { formatGrade, GRADE_SELECT, notifyGradePosted, round2 } = require('../services/grades');
const { awardForSubmission } = require('../services/badges');
const { cents } = require('../services/rubrics');
const q = require('../services/quizzes');

const router = express.Router();

const iso = (d) => (d instanceof Date ? d.toISOString() : d);

function assertQuiz(assignment) {
  if (assignment.kind !== 'quiz') throw new AppError(409, 'NOT_A_QUIZ', 'Bu ödev bir quiz değil');
}

// Eğitmen ise ders eğitmeni, değilse kayıtlı ve atanmış öğrenci olmalı (req.assignment doldurulur)
async function loadForParticipant(req, res) {
  if (req.user.role === 'instructor') await requireCourseInstructor('assignment')(req, res, () => {});
  else await requireEnrollment('assignment')(req, res, () => {});
  assertQuiz(req.assignment);
}

const countAttempts = async (db, assignmentId) => {
  const { rows: [r] } = await db.query('SELECT COUNT(*)::int AS n FROM quiz_attempts WHERE assignment_id = $1', [assignmentId]);
  return r.n;
};

async function instructorQuiz(db, assignment) {
  const [settings, questions, attempts] = await Promise.all([
    q.loadSettings(db, assignment.id),
    q.loadQuestions(db, assignment.id),
    countAttempts(db, assignment.id),
  ]);
  return {
    assignmentId: assignment.id,
    settings,
    questions: questions.map((row) => q.formatQuestion(row, { withCorrect: true })),
    totalPoints: q.totalPoints(questions),
    maxPoints: assignment.max_points,
    attemptCount: attempts,
    // Deneme başladıktan sonra sorular değiştirilemez (ayarlar değişebilir)
    locked: attempts > 0,
  };
}

/* ---------- Düzenleyici ---------- */

router.get('/:id/quiz', authenticate, validate({ params: idParamSchema }), async (req, res) => {
  await loadForParticipant(req, res);
  const a = req.assignment;
  if (req.user.role === 'instructor') return res.status(200).json({ quiz: await instructorQuiz(pool, a) });

  // Öğrenci: sorular deneme başlatılınca gelir; burada yalnızca özet
  await q.finalizeExpiredAttempts(a.id, req.user.id);
  const [settings, questions] = await Promise.all([q.loadSettings(pool, a.id), q.loadQuestions(pool, a.id)]);
  const { rows: attempts } = await pool.query(
    'SELECT id, submitted_at FROM quiz_attempts WHERE assignment_id = $1 AND student_id = $2',
    [a.id, req.user.id],
  );
  const open = attempts.find((r) => r.submitted_at == null);
  res.status(200).json({
    quiz: {
      assignmentId: a.id,
      settings: {
        timeLimitMinutes: settings.timeLimitMinutes,
        maxAttempts: settings.maxAttempts,
        showCorrectAnswers: settings.showCorrectAnswers,
      },
      questionCount: questions.length,
      totalPoints: q.totalPoints(questions),
      attemptsUsed: attempts.length,
      openAttemptId: open ? open.id : null,
    },
  });
});

router.put(
  '/:id/quiz',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema, body: q.quizBodySchema }),
  async (req, res) => {
    const a = req.assignment;
    assertQuiz(a);
    const { settings, questions } = req.body;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Aynı anda başlayan denemeyle yarışmasın diye ödev satırı kilitlenir
      await client.query('SELECT id FROM assignments WHERE id = $1 FOR UPDATE', [a.id]);
      if (questions) {
        if (await countAttempts(client, a.id) > 0) {
          throw new AppError(409, 'QUIZ_IN_USE', 'Quiz denemeleri başladı; sorular artık değiştirilemez');
        }
        // Yayındaki quizde toplam puan azami puana eşit kalmalı
        if (a.is_published) {
          const total = questions.reduce((s, x) => s + cents(x.points), 0);
          if (questions.length === 0 || total !== cents(a.max_points)) {
            throw new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [{
              path: 'questions',
              message: `Yayındaki quizde soru puanlarının toplamı azami puana (${a.max_points}) eşit olmalı`,
            }]);
          }
        }
        await client.query('DELETE FROM quiz_questions WHERE assignment_id = $1', [a.id]);
        for (const [i, x] of questions.entries()) {
          await client.query(
            `INSERT INTO quiz_questions (assignment_id, position, type, prompt, options, correct, points)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)`,
            [a.id, i + 1, x.type, x.prompt, JSON.stringify(x.options),
              JSON.stringify(x.type === 'short_text' ? (x.correct ?? null) : x.correct), x.points],
          );
        }
      }
      if (settings) {
        const s = { ...(await q.loadSettings(client, a.id)), ...settings };
        await client.query(
          `INSERT INTO quiz_settings
             (assignment_id, time_limit_minutes, max_attempts, shuffle_questions, show_correct_answers, auto_return)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (assignment_id) DO UPDATE SET
             time_limit_minutes = EXCLUDED.time_limit_minutes,
             max_attempts = EXCLUDED.max_attempts,
             shuffle_questions = EXCLUDED.shuffle_questions,
             show_correct_answers = EXCLUDED.show_correct_answers,
             auto_return = EXCLUDED.auto_return,
             updated_at = now()`,
          [a.id, s.timeLimitMinutes, s.maxAttempts, s.shuffleQuestions, s.showCorrectAnswers, s.autoReturn],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    res.status(200).json({ quiz: await instructorQuiz(pool, a) });
  },
);

/* ---------- Öğrenci denemeleri ---------- */

async function loadOwnAttempt(db, req, { lock = false } = {}) {
  const { rows: [attempt] } = await db.query(
    `SELECT * FROM quiz_attempts WHERE id = $1 AND assignment_id = $2 AND student_id = $3${lock ? ' FOR UPDATE' : ''}`,
    [req.params.attemptId, req.assignment.id, req.user.id],
  );
  if (!attempt) throw new AppError(404, 'NOT_FOUND', 'Deneme bulunamadı');
  return attempt;
}

const submittedError = () => new AppError(409, 'ATTEMPT_SUBMITTED', 'Bu deneme zaten gönderildi');
const pastGrace = (attempt, now) => now.getTime() > attempt.expires_at.getTime() + q.GRACE_MS;

// Deneme başlat; açık deneme varsa onu döner (200)
router.post(
  '/:id/quiz/attempts',
  authenticate,
  requireEnrollment('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const a = req.assignment;
    assertQuiz(a);
    await q.finalizeExpiredAttempts(a.id, req.user.id);

    const client = await pool.connect();
    let attempt;
    let created = false;
    let questions;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1, $2)', [a.id, req.user.id]);
      questions = await q.loadQuestions(client, a.id);
      ({ rows: [attempt] } = await client.query(
        'SELECT * FROM quiz_attempts WHERE assignment_id = $1 AND student_id = $2 AND submitted_at IS NULL',
        [a.id, req.user.id],
      ));
      if (!attempt) {
        const settings = await q.loadSettings(client, a.id);
        const used = (await client.query(
          'SELECT COUNT(*)::int AS n FROM quiz_attempts WHERE assignment_id = $1 AND student_id = $2',
          [a.id, req.user.id],
        )).rows[0].n;
        if (used >= settings.maxAttempts) {
          throw new AppError(409, 'MAX_ATTEMPTS', 'Deneme hakkınız doldu');
        }
        const now = new Date();
        await checkDeadline(client, a.id, req.user.id, now);
        if (questions.length === 0) throw new AppError(409, 'QUIZ_EMPTY', 'Quizde soru yok');
        // Süre sınırı ile ödevin kapanış zamanından erken olanı
        let expiresAt = await q.closingTime(client, a.id, req.user.id);
        if (settings.timeLimitMinutes) {
          const limitEnd = new Date(now.getTime() + settings.timeLimitMinutes * 60 * 1000);
          if (limitEnd < expiresAt) expiresAt = limitEnd;
        }
        const ids = questions.map((x) => x.id);
        const order = settings.shuffleQuestions ? q.shuffle(ids) : ids;
        ({ rows: [attempt] } = await client.query(
          `INSERT INTO quiz_attempts (assignment_id, student_id, attempt_no, started_at, expires_at, question_order)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING *`,
          [a.id, req.user.id, used + 1, now, expiresAt, JSON.stringify(order)],
        ));
        created = true;
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    res.status(created ? 201 : 200).json({ attempt: q.formatOpenAttempt(attempt, questions) });
  },
);

const autosaveSchema = z.object({ answers: q.answersSchema });
const submitSchema = z.object({ answers: q.answersSchema.optional() }).optional();

// Otomatik kayıt: gönderilen cevaplar mevcutlarla birleştirilir (null cevabı temizler)
router.put(
  '/:id/quiz/attempts/:attemptId',
  authenticate,
  requireEnrollment('assignment'),
  validate({ params: q.attemptParamsSchema, body: autosaveSchema }),
  async (req, res) => {
    assertQuiz(req.assignment);
    const attempt = await loadOwnAttempt(pool, req);
    if (attempt.submitted_at != null) throw submittedError();
    if (pastGrace(attempt, new Date())) throw new AppError(409, 'ATTEMPT_EXPIRED', 'Deneme süresi doldu');
    const questions = await q.loadQuestions(pool, req.assignment.id);
    q.validateAnswers(questions, req.body.answers);
    const { rows: [row] } = await pool.query(
      `UPDATE quiz_attempts SET answers = answers || $2::jsonb
        WHERE id = $1 AND submitted_at IS NULL RETURNING id, answers, updated_at`,
      [attempt.id, JSON.stringify(req.body.answers)],
    );
    if (!row) throw submittedError();
    res.status(200).json({ attempt: { id: row.id, answers: row.answers, savedAt: iso(row.updated_at) } });
  },
);

// Denemeyi gönder. Süre (pay dahil) dolduysa gövdedeki cevaplar yok sayılır ve kayıtlı cevaplarla
// süre bitimi zamanında gönderilir.
router.post(
  '/:id/quiz/attempts/:attemptId/submit',
  authenticate,
  requireEnrollment('assignment'),
  validate({ params: q.attemptParamsSchema, body: submitSchema }),
  async (req, res) => {
    assertQuiz(req.assignment);
    const answers = req.body?.answers;
    const questions = await q.loadQuestions(pool, req.assignment.id);
    if (answers) q.validateAnswers(questions, answers);

    const client = await pool.connect();
    let result;
    let attempt;
    try {
      await client.query('BEGIN');
      attempt = await loadOwnAttempt(client, req, { lock: true });
      if (attempt.submitted_at != null) throw submittedError();
      const now = new Date();
      let at = attempt.expires_at;
      if (!pastGrace(attempt, now)) {
        if (now < at) at = now;
        if (answers) {
          ({ rows: [attempt] } = await client.query(
            'UPDATE quiz_attempts SET answers = answers || $2::jsonb WHERE id = $1 RETURNING *',
            [attempt.id, JSON.stringify(answers)],
          ));
        }
      }
      result = await q.finalizeAttempt(client, attempt, at);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    if (result.status === 'expired') throw new AppError(403, 'DEADLINE_PASSED', 'Teslim süresi doldu');
    // Not hemen geri verildiyse rozetler notifyGradePosted içinde hesaplanır
    if (result.returned) await notifyGradePosted([result.notice]);
    else await awardForSubmission(result.submission.id);
    const s = result.submission;
    res.status(201).json({
      attempt: { id: attempt.id, attemptNo: attempt.attempt_no, status: 'submitted', submittedAt: iso(s.submittedAt) },
      submission: {
        id: s.id, assignmentId: req.assignment.id, version: s.version, isLate: s.isLate, submittedAt: iso(s.submittedAt),
      },
      gradeReturned: result.returned,
    });
  },
);

// Deneme satırları + not (geri verilmişse öğrenciye) sorgusu
const ATTEMPT_SELECT = `
  SELECT t.*, s.is_late, s.version,
         (s.version = (SELECT MAX(version) FROM submissions
                        WHERE assignment_id = t.assignment_id AND student_id = t.student_id)) AS is_latest,
         g.id AS grade_id, g.points AS grade_points, g.late_penalty_applied AS grade_late_penalty_applied,
         g.graded_by AS grade_graded_by, gu.full_name AS grade_graded_by_name, g.graded_at AS grade_graded_at,
         g.returned_at AS grade_returned_at, g.updated_at AS grade_updated_at,
         u.full_name AS student_name, u.email AS student_email
    FROM quiz_attempts t
    JOIN users u ON u.id = t.student_id
    LEFT JOIN submissions s ON s.id = t.submission_id
    LEFT JOIN grades g ON g.submission_id = s.id
    LEFT JOIN users gu ON gu.id = g.graded_by
`;

function gradeOf(r) {
  if (r.grade_id == null) return null;
  return formatGrade({
    id: r.grade_id,
    submission_id: r.submission_id,
    points: r.grade_points,
    late_penalty_applied: r.grade_late_penalty_applied,
    graded_by: r.grade_graded_by,
    graded_by_name: r.grade_graded_by_name,
    graded_at: r.grade_graded_at,
    returned_at: r.grade_returned_at,
    updated_at: r.grade_updated_at,
  });
}

function attemptBase(r) {
  return {
    id: r.id,
    attemptNo: r.attempt_no,
    status: q.attemptStatus(r),
    startedAt: iso(r.started_at),
    expiresAt: iso(r.expires_at),
    submittedAt: iso(r.submitted_at),
    submissionId: r.submission_id,
    isLate: r.submission_id == null ? null : r.is_late,
  };
}

// Öğrencinin kendi denemeleri. Not ve soru bazında sonuç yalnızca not geri verildiyse;
// doğru cevaplar ayrıca "doğru cevapları göster" ayarı açıksa döner.
router.get(
  '/:id/quiz/my-attempts',
  authenticate,
  requireEnrollment('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const a = req.assignment;
    assertQuiz(a);
    await q.finalizeExpiredAttempts(a.id, req.user.id);
    const [settings, questions] = await Promise.all([q.loadSettings(pool, a.id), q.loadQuestions(pool, a.id)]);
    const { rows } = await pool.query(
      `${ATTEMPT_SELECT} WHERE t.assignment_id = $1 AND t.student_id = $2 ORDER BY t.attempt_no DESC`,
      [a.id, req.user.id],
    );
    res.status(200).json({
      items: rows.map((r) => {
        const returned = r.grade_returned_at != null;
        return {
          ...attemptBase(r),
          grade: returned ? gradeOf(r) : null,
          results: returned ? q.questionResults(questions, r, { withCorrect: settings.showCorrectAnswers }) : null,
        };
      }),
    });
  },
);

function instructorAttempt(r, questions) {
  const manual = r.manual_points;
  return {
    ...attemptBase(r),
    student: { id: r.student_id, fullName: r.student_name, email: r.student_email },
    isLatest: r.submission_id == null ? null : r.is_latest,
    autoPoints: r.auto_points == null ? null : Number(r.auto_points),
    manualPoints: q.manualSum(manual),
    needsReview: r.submission_id != null && q.needsReview(questions, manual),
    grade: gradeOf(r),
    results: q.questionResults(questions, r, { withCorrect: true }),
  };
}

// Eğitmen: tüm denemeler (öğrenci adına, deneme sırasına göre)
router.get(
  '/:id/quiz/attempts',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: idParamSchema }),
  async (req, res) => {
    const a = req.assignment;
    assertQuiz(a);
    await q.finalizeExpiredAttempts(a.id);
    const questions = await q.loadQuestions(pool, a.id);
    const { rows } = await pool.query(
      `${ATTEMPT_SELECT} WHERE t.assignment_id = $1 ORDER BY u.full_name, u.id, t.attempt_no`,
      [a.id],
    );
    res.status(200).json({ items: rows.map((r) => instructorAttempt(r, questions)) });
  },
);

// Eğitmen: açık uçlu sorulara puan verir; not = otomatik puan + elle verilen puanlar (geç cezası
// yeniden hesaplanır). Not taslaksa taslak kalır; returnNow ile aynı adımda geri verilir.
router.put(
  '/:id/quiz/attempts/:attemptId/manual-points',
  authenticate,
  requireCourseInstructor('assignment'),
  validate({ params: q.attemptParamsSchema, body: q.manualPointsSchema }),
  async (req, res) => {
    const a = req.assignment;
    assertQuiz(a);
    const questions = await q.loadQuestions(pool, a.id);
    const byId = new Map(questions.map((x) => [x.id, x]));
    req.body.scores.forEach((s, i) => {
      const question = byId.get(s.questionId);
      const bad = (message) => new AppError(400, 'VALIDATION_ERROR', 'Gönderilen bilgiler geçersiz', [
        { path: `scores.${i}`, message },
      ]);
      if (!question) throw bad('Soru bu quizde yok');
      if (question.type !== 'short_text') throw bad('Yalnızca açık uçlu sorular elle puanlanır');
      if (s.points != null && cents(s.points) > cents(question.points)) {
        throw bad(`Puan en fazla ${Number(question.points)} olabilir`);
      }
    });

    const client = await pool.connect();
    let saved;
    let row;
    try {
      await client.query('BEGIN');
      ({ rows: [row] } = await client.query(
        `SELECT t.*, s.is_late, s.version,
                (SELECT MAX(version) FROM submissions WHERE assignment_id = t.assignment_id AND student_id = t.student_id) AS latest_version
           FROM quiz_attempts t LEFT JOIN submissions s ON s.id = t.submission_id
          WHERE t.id = $1 AND t.assignment_id = $2 FOR UPDATE OF t`,
        [req.params.attemptId, a.id],
      ));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Deneme bulunamadı');
      if (row.submission_id == null) throw new AppError(409, 'NOT_SUBMITTED', 'Deneme gönderilmedi');
      if (row.version !== row.latest_version) {
        throw new AppError(409, 'NOT_LATEST_VERSION', 'Not yalnızca öğrencinin son teslimine girilebilir');
      }
      const manual = { ...row.manual_points };
      for (const s of req.body.scores) {
        if (s.points == null) delete manual[String(s.questionId)];
        else manual[String(s.questionId)] = s.points;
      }
      await client.query('UPDATE quiz_attempts SET manual_points = $2::jsonb WHERE id = $1', [row.id, JSON.stringify(manual)]);
      const points = round2(Number(row.auto_points) + q.manualSum(manual));
      const returnNow = req.body.returnNow === true;
      const penaltyPercent = row.is_late ? a.late_penalty_percent : 0;
      ({ rows: [saved] } = await client.query(
        `WITH prev AS (SELECT returned_at FROM grades WHERE submission_id = $1)
         INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by, returned_at, returned_by)
         VALUES ($1, $2::numeric, ROUND($2::numeric * $3 / 100, 2), $4,
                 CASE WHEN $5::boolean THEN now() END, CASE WHEN $5::boolean THEN $4::int END)
         ON CONFLICT (submission_id) DO UPDATE SET
           points = EXCLUDED.points,
           late_penalty_applied = EXCLUDED.late_penalty_applied,
           graded_by = EXCLUDED.graded_by,
           graded_at = now(),
           returned_at = COALESCE(grades.returned_at, EXCLUDED.returned_at),
           returned_by = CASE WHEN grades.returned_at IS NULL THEN EXCLUDED.returned_by ELSE grades.returned_by END
         RETURNING id, (returned_at IS NOT NULL AND (SELECT returned_at FROM prev) IS NULL) AS newly_returned`,
        [row.submission_id, points, penaltyPercent, req.user.id, returnNow],
      ));
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    if (saved.newly_returned) {
      await notifyGradePosted([{ studentId: row.student_id, submissionId: row.submission_id, title: a.title }]);
    }
    const { rows: [full] } = await pool.query(`${ATTEMPT_SELECT} WHERE t.id = $1`, [row.id]);
    const { rows: [grade] } = await pool.query(`${GRADE_SELECT} WHERE g.id = $1`, [saved.id]);
    res.status(200).json({ attempt: instructorAttempt(full, questions), grade: formatGrade(grade) });
  },
);

module.exports = router;
