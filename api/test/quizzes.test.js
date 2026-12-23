// Quiz / test: düzenleyici, yayın kuralı, denemeler, otomatik puanlama, süre sınırı ve elle puanlama.
// Her test kendi dersini oluşturur; seed'e dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { makePdf } = require('./helpers/makePdf');
const { scoreAnswer, autoScore } = require('../src/services/quizzes');
const { publishScheduledAssignments } = require('../src/services/publish');

const DOMAIN = '@quiz-test.local';

async function cleanup() {
  await pool.query(
    'DELETE FROM submissions WHERE student_id IN (SELECT id FROM users WHERE email LIKE $1)',
    [`%${DOMAIN}`],
  );
  await pool.query(
    'DELETE FROM courses WHERE instructor_id IN (SELECT id FROM users WHERE email LIKE $1)',
    [`%${DOMAIN}`],
  );
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%${DOMAIN}`]);
}

async function createUser(name, role) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, 'h', $3) RETURNING id, email, full_name, role, is_active, created_at`,
    [`${name}${DOMAIN}`, name, role],
  );
  return { ...row, token: signToken(row).token };
}

const as = (u) => ({ Authorization: `Bearer ${u.token}` });
const future = (days = 7) => new Date(Date.now() + days * 86400e3).toISOString();

const OBJECTIVE = [
  { type: 'single', prompt: '2 + 2 = ?', options: ['3', '4', '5'], correct: 1, points: 40 },
  { type: 'multiple', prompt: 'Asal sayılar', options: ['2', '4', '5', '9'], correct: [0, 2], points: 30 },
  { type: 'true_false', prompt: 'SQL bir sorgu dilidir', correct: true, points: 30 },
];

let hoca; let hoca2; let ali; let veli; let courseId;

const api = {
  getQuiz: (u, id) => request(app).get(`/api/assignments/${id}/quiz`).set(as(u)),
  putQuiz: (u, id, body) => request(app).put(`/api/assignments/${id}/quiz`).set(as(u)).send(body),
  start: (u, id) => request(app).post(`/api/assignments/${id}/quiz/attempts`).set(as(u)),
  save: (u, id, tid, answers) => request(app).put(`/api/assignments/${id}/quiz/attempts/${tid}`).set(as(u)).send({ answers }),
  submit: (u, id, tid, answers) => request(app)
    .post(`/api/assignments/${id}/quiz/attempts/${tid}/submit`).set(as(u)).send(answers ? { answers } : {}),
  mine: (u, id) => request(app).get(`/api/assignments/${id}/quiz/my-attempts`).set(as(u)),
  list: (u, id) => request(app).get(`/api/assignments/${id}/quiz/attempts`).set(as(u)),
  manual: (u, id, tid, body) => request(app)
    .put(`/api/assignments/${id}/quiz/attempts/${tid}/manual-points`).set(as(u)).send(body),
  publish: (u, id) => request(app).post(`/api/assignments/${id}/publish`).set(as(u)),
};

async function createQuiz(extra = {}) {
  const res = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca))
    .send({ title: 'Quiz 1', dueAt: future(), kind: 'quiz', ...extra });
  expect(res.status).toBe(201);
  return res.body.assignment.id;
}

// Soruları kaydedip yayınlanmış quiz kimliğini döner
async function publishedQuiz(questions = OBJECTIVE, settings = undefined, extra = {}) {
  const id = await createQuiz(extra);
  const put = await api.putQuiz(hoca, id, { questions, ...(settings ? { settings } : {}) });
  expect(put.status).toBe(200);
  const pub = await api.publish(hoca, id);
  expect(pub.status).toBe(200);
  return id;
}

const qid = (attempt, i) => attempt.questions.find((x) => x.position === i + 1).id;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('QZ101', 'Quiz dersi', '2026 Güz', $1, 'QZ101XXX') RETURNING id`,
    [hoca.id],
  );
  courseId = c.id;
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)', [courseId, ali.id, veli.id]);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('puanlama fonksiyonları', () => {
  test('tek seçim, çoklu seçim (tam eşleşme), doğru/yanlış; açık uçlu null', () => {
    const [s, m, tf] = OBJECTIVE.map((x, i) => ({ ...x, id: i + 1 }));
    expect(scoreAnswer(s, 1)).toBe(40);
    expect(scoreAnswer(s, 0)).toBe(0);
    expect(scoreAnswer(m, [2, 0])).toBe(30);
    expect(scoreAnswer(m, [0])).toBe(0);
    expect(scoreAnswer(m, [0, 2, 3])).toBe(0);
    expect(scoreAnswer(tf, true)).toBe(30);
    expect(scoreAnswer(tf, undefined)).toBe(0);
    expect(scoreAnswer({ type: 'short_text', points: 5 }, 'x')).toBeNull();
    expect(autoScore([s, m, tf], { 1: 1, 2: [0, 2], 3: false })).toBe(70);
  });
});

describe('quiz düzenleyici ve yayın', () => {
  test('quiz oluşturulur; sorular ve ayarlar kaydedilir; eğitmen doğru cevapları görür', async () => {
    const id = await createQuiz();
    const a = await request(app).get(`/api/assignments/${id}`).set(as(hoca));
    expect(a.body.assignment.kind).toBe('quiz');

    const empty = await api.getQuiz(hoca, id);
    expect(empty.status).toBe(200);
    expect(empty.body.quiz).toMatchObject({
      questions: [], totalPoints: 0, maxPoints: 100, locked: false,
      settings: { timeLimitMinutes: null, maxAttempts: 1, shuffleQuestions: false, showCorrectAnswers: true, autoReturn: true },
    });

    const put = await api.putQuiz(hoca, id, { questions: OBJECTIVE, settings: { timeLimitMinutes: 20, maxAttempts: 2 } });
    expect(put.status).toBe(200);
    expect(put.body.quiz.totalPoints).toBe(100);
    expect(put.body.quiz.settings).toMatchObject({ timeLimitMinutes: 20, maxAttempts: 2, autoReturn: true });
    expect(put.body.quiz.questions[1]).toMatchObject({ position: 2, type: 'multiple', correct: [0, 2], points: 30 });

    // Yalnızca ayar güncellemesi soruları değiştirmez
    const s = await api.putQuiz(hoca, id, { settings: { shuffleQuestions: true } });
    expect(s.body.quiz.questions).toHaveLength(3);
    expect(s.body.quiz.settings).toMatchObject({ timeLimitMinutes: 20, shuffleQuestions: true });

    expect((await api.getQuiz(hoca2, id)).status).toBe(403);
  });

  test('geçersiz sorular 400 (alan yolu ile)', async () => {
    const id = await createQuiz();
    const res = await api.putQuiz(hoca, id, {
      questions: [
        { type: 'single', prompt: 'x', options: ['a'], correct: 3, points: 10 },
        { type: 'true_false', prompt: 'y', correct: 'evet', points: 10 },
        { type: 'multiple', prompt: 'z', options: ['a', 'b'], correct: [], points: 0 },
      ],
    });
    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d) => d.path);
    expect(paths).toEqual(expect.arrayContaining([
      'questions.0.options', 'questions.0.correct', 'questions.1.correct', 'questions.2.correct', 'questions.2.points',
    ]));
  });

  test('yayın: soru yoksa ya da puan toplamı azami puana eşit değilse 400; zamanlanmış yayın hazır olmayan quizi atlar', async () => {
    const id = await createQuiz();
    let pub = await api.publish(hoca, id);
    expect(pub.status).toBe(400);
    expect(pub.body.error.details[0].path).toBe('quiz');

    await api.putQuiz(hoca, id, { questions: OBJECTIVE.slice(0, 2) });
    pub = await api.publish(hoca, id);
    expect(pub.status).toBe(400);
    expect(pub.body.error.details[0].message).toMatch(/70/);

    // Zamanlanmış yayın: zamanı gelse de hazır olmayan quiz yayınlanmaz
    await pool.query("UPDATE assignments SET scheduled_publish_at = now() - interval '1 minute' WHERE id = $1", [id]);
    let { published } = await publishScheduledAssignments(new Date());
    expect(published.map((r) => r.id)).not.toContain(id);

    await api.putQuiz(hoca, id, { questions: OBJECTIVE });
    ({ published } = await publishScheduledAssignments(new Date()));
    expect(published.map((r) => r.id)).toContain(id);

    // Yayındaki quizde puan toplamı ve azami puan uyumlu kalmalı
    const bad = await api.putQuiz(hoca, id, { questions: OBJECTIVE.slice(0, 1) });
    expect(bad.status).toBe(400);
    const patch = await request(app).patch(`/api/assignments/${id}`).set(as(hoca)).send({ maxPoints: 90 });
    expect(patch.status).toBe(400);
    expect(patch.body.error.details[0].path).toBe('maxPoints');
    const kind = await request(app).patch(`/api/assignments/${id}`).set(as(hoca)).send({ kind: 'file' });
    expect(kind.status).toBe(409);
  });

  test('dosya ödevine quiz uçları 409 NOT_A_QUIZ; quize dosya teslimi 409 QUIZ_ASSIGNMENT', async () => {
    const { rows: [f] } = await pool.query(
      `INSERT INTO assignments (course_id, title, due_at, is_published) VALUES ($1, 'Dosya', now() + interval '1 day', TRUE)
       RETURNING id`,
      [courseId],
    );
    expect((await api.getQuiz(hoca, f.id)).body.error.code).toBe('NOT_A_QUIZ');
    expect((await api.start(ali, f.id)).status).toBe(409);

    const id = await publishedQuiz();
    const up = await request(app).post(`/api/assignments/${id}/submissions`).set(as(ali))
      .attach('file', makePdf('quiz'), 'cevap.pdf');
    expect(up.status).toBe(409);
    expect(up.body.error.code).toBe('QUIZ_ASSIGNMENT');
  });

  test('quiz grup ödevi olamaz (oluşturma ve PATCH 400)', async () => {
    const created = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca)).send({
      title: 'Grup quiz', dueAt: new Date(Date.now() + 86400000).toISOString(), kind: 'quiz', isGroup: true,
    });
    expect(created.status).toBe(400);
    const ok = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca)).send({
      title: 'Bireysel quiz', dueAt: new Date(Date.now() + 86400000).toISOString(), kind: 'quiz',
    });
    expect(ok.status).toBe(201);
    const patched = await request(app).patch(`/api/assignments/${ok.body.assignment.id}`).set(as(hoca)).send({ isGroup: true });
    expect(patched.status).toBe(400);
  });

  test('kopyalama soruları ve ayarları da kopyalar', async () => {
    const id = await publishedQuiz(OBJECTIVE, { maxAttempts: 3 });
    const dup = await request(app).post(`/api/assignments/${id}/duplicate`).set(as(hoca)).send({});
    expect(dup.status).toBe(201);
    expect(dup.body.assignment.kind).toBe('quiz');
    const q = await api.getQuiz(hoca, dup.body.assignment.id);
    expect(q.body.quiz.questions).toHaveLength(3);
    expect(q.body.quiz.settings.maxAttempts).toBe(3);
  });
});

describe('öğrenci denemeleri', () => {
  test('objektif quiz: deneme, otomatik kayıt, gönderme, otomatik puan ve geri verme', async () => {
    const id = await publishedQuiz();

    // Özet: soru metinleri yok
    const sum = await api.getQuiz(ali, id);
    expect(sum.status).toBe(200);
    expect(sum.body.quiz).toMatchObject({ questionCount: 3, totalPoints: 100, attemptsUsed: 0, openAttemptId: null });
    expect(sum.body.quiz.questions).toBeUndefined();

    const st = await api.start(ali, id);
    expect(st.status).toBe(201);
    const attempt = st.body.attempt;
    expect(attempt.status).toBe('in_progress');
    expect(attempt.questions).toHaveLength(3);
    for (const x of attempt.questions) expect(x).not.toHaveProperty('correct');
    expect(JSON.stringify(st.body)).not.toMatch(/correct/);

    // Açık deneme varken yeniden başlatmak aynı denemeyi döner
    const again = await api.start(ali, id);
    expect(again.status).toBe(200);
    expect(again.body.attempt.id).toBe(attempt.id);

    // Biçimi bozuk cevap ve bilinmeyen soru 400
    const bad = await api.save(ali, id, attempt.id, { [qid(attempt, 0)]: 7, 999999: 1 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d) => d.path)).toEqual([`answers.${qid(attempt, 0)}`, 'answers.999999']);

    const saved = await api.save(ali, id, attempt.id, { [qid(attempt, 0)]: 1, [qid(attempt, 1)]: [0] });
    expect(saved.status).toBe(200);
    // Başka öğrenci bu denemeye erişemez
    expect((await api.save(veli, id, attempt.id, {})).status).toBe(404);

    const sub = await api.submit(ali, id, attempt.id, { [qid(attempt, 1)]: [0, 2], [qid(attempt, 2)]: false });
    expect(sub.status).toBe(201);
    expect(sub.body).toMatchObject({ gradeReturned: true, submission: { version: 1, isLate: false } });
    expect((await api.submit(ali, id, attempt.id)).body.error.code).toBe('ATTEMPT_SUBMITTED');

    const mine = await api.mine(ali, id);
    expect(mine.body.items[0]).toMatchObject({ status: 'submitted', grade: { points: 70, finalPoints: 70 } });
    expect(mine.body.items[0].results.map((r) => r.awardedPoints)).toEqual([40, 30, 0]);
    expect(mine.body.items[0].results[2]).toMatchObject({ answer: false, correct: true });

    // Normal teslim listeleri ve bildirim de çalışır
    const subs = await request(app).get(`/api/assignments/${id}/my-submissions`).set(as(ali));
    expect(subs.body.items[0]).toMatchObject({ file: null, grade: { points: 70 } });
    const { rows: [n] } = await pool.query(
      "SELECT COUNT(*)::int AS n FROM notifications WHERE kind = 'grade_posted' AND related_id = $1",
      [sub.body.submission.id],
    );
    expect(n.n).toBe(1);
    const avg = await request(app).get(`/api/courses/${courseId}/my-average`).set(as(ali));
    expect(avg.body.average).toBe(70);

    // Deneme hakkı 1
    const max = await api.start(ali, id);
    expect(max.status).toBe(409);
    expect(max.body.error.code).toBe('MAX_ATTEMPTS');

    // Deneme başladı: sorular kilitli, ayarlar değişebilir
    const locked = await api.putQuiz(hoca, id, { questions: OBJECTIVE });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('QUIZ_IN_USE');
    expect((await api.putQuiz(hoca, id, { settings: { maxAttempts: 2 } })).status).toBe(200);
    const second = await api.start(ali, id);
    expect(second.status).toBe(201);
    expect(second.body.attempt.attemptNo).toBe(2);
  });

  test('doğru cevapları gösterme kapalıysa sonuçta correct alanı yok', async () => {
    const id = await publishedQuiz(OBJECTIVE, { showCorrectAnswers: false });
    const { body: { attempt } } = await api.start(ali, id);
    await api.submit(ali, id, attempt.id, { [qid(attempt, 0)]: 1 });
    const mine = await api.mine(ali, id);
    expect(mine.body.items[0].grade.points).toBe(40);
    expect(JSON.stringify(mine.body)).not.toMatch(/correct/);
  });

  test('açık uçlu soru: not taslak kalır, eğitmen puanlar ve geri verir', async () => {
    const questions = [
      { type: 'single', prompt: 'Başkent?', options: ['Ankara', 'İzmir'], correct: 0, points: 60 },
      { type: 'short_text', prompt: 'Normalizasyonu açıklayın', correct: 'Tekrarı azaltma', points: 40 },
    ];
    const id = await publishedQuiz(questions);
    const { body: { attempt } } = await api.start(ali, id);
    const sub = await api.submit(ali, id, attempt.id, { [qid(attempt, 0)]: 0, [qid(attempt, 1)]: 'Veri tekrarını azaltır' });
    expect(sub.status).toBe(201);
    expect(sub.body.gradeReturned).toBe(false);

    // Öğrenci taslak notu ve doğru cevapları görmez
    const mine = await api.mine(ali, id);
    expect(mine.body.items[0]).toMatchObject({ status: 'submitted', grade: null, results: null });
    expect(JSON.stringify(mine.body)).not.toMatch(/correct|Tekrarı/);

    const list = await api.list(hoca, id);
    expect(list.status).toBe(200);
    const item = list.body.items[0];
    expect(item).toMatchObject({
      student: { id: ali.id }, autoPoints: 60, manualPoints: 0, needsReview: true, isLatest: true,
      grade: { points: 60, returnedAt: null },
    });
    expect(item.results[1]).toMatchObject({ answer: 'Veri tekrarını azaltır', awardedPoints: null, needsManual: true });
    expect((await api.list(ali, id)).status).toBe(403);

    const shortId = item.results[1].id;
    const tooMuch = await api.manual(hoca, id, item.id, { scores: [{ questionId: shortId, points: 41 }] });
    expect(tooMuch.status).toBe(400);
    const objective = await api.manual(hoca, id, item.id, { scores: [{ questionId: item.results[0].id, points: 1 }] });
    expect(objective.status).toBe(400);

    const draft = await api.manual(hoca, id, item.id, { scores: [{ questionId: shortId, points: 30 }] });
    expect(draft.status).toBe(200);
    expect(draft.body.grade).toMatchObject({ points: 90, returnedAt: null });
    expect(draft.body.attempt).toMatchObject({ needsReview: false, manualPoints: 30 });
    expect((await api.mine(ali, id)).body.items[0].grade).toBeNull();

    const ret = await api.manual(hoca, id, item.id, { scores: [{ questionId: shortId, points: 35 }], returnNow: true });
    expect(ret.body.grade.points).toBe(95);
    expect(ret.body.grade.returnedAt).not.toBeNull();
    const after = await api.mine(ali, id);
    expect(after.body.items[0].grade.points).toBe(95);
    expect(after.body.items[0].results[1]).toMatchObject({ awardedPoints: 35, correct: 'Tekrarı azaltma' });
  });

  test('süre sınırı sunucuda: süre dolunca kayıt 409, gönderme kayıtlı cevaplarla süre bitiminde yapılır', async () => {
    const id = await publishedQuiz(OBJECTIVE, { timeLimitMinutes: 10, maxAttempts: 2 });
    const { body: { attempt } } = await api.start(ali, id);
    const limit = new Date(attempt.expiresAt).getTime() - new Date(attempt.startedAt).getTime();
    expect(limit).toBe(10 * 60 * 1000);
    await api.save(ali, id, attempt.id, { [qid(attempt, 0)]: 1 });

    // Süre (ve 30 sn pay) dolmuş gibi
    await pool.query(
      "UPDATE quiz_attempts SET started_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes' WHERE id = $1",
      [attempt.id],
    );
    const late = await api.save(ali, id, attempt.id, { [qid(attempt, 2)]: true });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('ATTEMPT_EXPIRED');
    const sub = await api.submit(ali, id, attempt.id, { [qid(attempt, 2)]: true });
    expect(sub.status).toBe(201);
    const { rows: [t] } = await pool.query('SELECT submitted_at, expires_at FROM quiz_attempts WHERE id = $1', [attempt.id]);
    expect(t.submitted_at.getTime()).toBe(t.expires_at.getTime());
    expect((await api.mine(ali, id)).body.items[0].grade.points).toBe(40); // son cevap sayılmadı

    // Gönderilmeden süresi dolan deneme listelemede otomatik gönderilir
    const { body: { attempt: a2 } } = await api.start(ali, id);
    await api.save(ali, id, a2.id, { [qid(a2, 2)]: true });
    await pool.query("UPDATE quiz_attempts SET expires_at = now() - interval '5 minutes' WHERE id = $1", [a2.id]);
    const list = await api.mine(ali, id);
    expect(list.body.items[0]).toMatchObject({ attemptNo: 2, status: 'submitted', grade: { points: 30 } });
  });

  test('teslim tarihi: geçtiyse başlatılamaz; cezalı geç teslimde ceza uygulanır', async () => {
    const id = await publishedQuiz(OBJECTIVE, undefined, { latePolicy: 'penalty', lateWindowHours: 24, latePenaltyPercent: 10 });
    await pool.query("UPDATE assignments SET due_at = now() - interval '1 hour' WHERE id = $1", [id]);
    const { body: { attempt }, status } = await api.start(ali, id);
    expect(status).toBe(201);
    // Deneme ödevin kapanışından (teslim tarihi + 24 saat) önce biter
    expect(new Date(attempt.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 23 * 3600e3 + 60e3);
    const sub = await api.submit(ali, id, attempt.id, {
      [qid(attempt, 0)]: 1, [qid(attempt, 1)]: [0, 2], [qid(attempt, 2)]: true,
    });
    expect(sub.body.submission.isLate).toBe(true);
    const mine = await api.mine(ali, id);
    expect(mine.body.items[0].grade).toMatchObject({ points: 100, latePenaltyApplied: 10, finalPoints: 90 });

    await pool.query("UPDATE assignments SET due_at = now() - interval '2 days' WHERE id = $1", [id]);
    const closed = await api.start(veli, id);
    expect(closed.status).toBe(403);
    expect(closed.body.error.code).toBe('DEADLINE_PASSED');
  });

  test('taslak ve atanmamış quiz öğrenciye 404', async () => {
    const draft = await createQuiz();
    await api.putQuiz(hoca, draft, { questions: OBJECTIVE });
    expect((await api.getQuiz(ali, draft)).status).toBe(404);
    expect((await api.start(ali, draft)).status).toBe(404);

    const id = await publishedQuiz(OBJECTIVE, undefined, { assigneeIds: [ali.id] });
    expect((await api.start(ali, id)).status).toBe(201);
    expect((await api.start(veli, id)).status).toBe(404);
  });
});
