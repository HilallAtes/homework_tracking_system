// Rubrik (dereceli puanlama anahtarı) uçları ve rubrikle notlandırma. Gerçek veritabanı gerekir.
// Her test kendi dersini/kullanıcılarını oluşturur; seed verisine dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');

const DOMAIN = '@rubrics-test.local';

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

let hoca; let hoca2; let ali; let veli; let dis; let courseId; let assignmentId;

async function makeAssignment({ maxPoints = 100, published = true, latePenaltyPercent = 0 } = {}) {
  const penalty = latePenaltyPercent > 0;
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, max_points, late_policy, late_window_hours,
                              late_penalty_percent, is_published)
     VALUES ($1, 'Rubrikli ödev', now() + interval '7 days', $2, $3, $4, $5, $6) RETURNING id`,
    [courseId, maxPoints, penalty ? 'penalty' : 'closed', penalty ? 24 : 0, latePenaltyPercent, published],
  );
  return row.id;
}

async function makeSubmission(student, { version = 1, isLate = false, assignment = assignmentId } = {}) {
  const { rows: [row] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id, version, is_late) VALUES ($1, $2, $3, $4) RETURNING id',
    [assignment, student.id, version, isLate],
  );
  return row.id;
}

const CRITERIA = [
  {
    title: 'İçerik',
    description: 'Gereksinimler eksiksiz mi?',
    maxPoints: 60,
    levels: [{ label: 'Mükemmel', points: 60 }, { label: 'Yeterli', points: 40 }, { label: 'Zayıf', points: 10 }],
  },
  { title: 'Biçim', maxPoints: 40 },
];

const putRubric = (user, criteria, id = assignmentId) => request(app)
  .put(`/api/assignments/${id}/rubric`).set(as(user)).send({ criteria });
const getRubric = (user, id = assignmentId) => request(app).get(`/api/assignments/${id}/rubric`).set(as(user));
// Notlar hemen geri verilir (öğrenci görünümü testleri için; taslak akışı grade-return.test.js'te)
const grade = (user, submissionId, body) => request(app)
  .put(`/api/submissions/${submissionId}/grade`).set(as(user)).send({ ...body, returnNow: true });

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  dis = await createUser('dis', 'student');
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('RB101', 'Rubrik dersi', '2026 Güz', $1, 'RB101XXX') RETURNING id`,
    [hoca.id],
  );
  courseId = c.id;
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)', [courseId, ali.id, veli.id]);
  assignmentId = await makeAssignment();
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('GET/PUT /api/assignments/:id/rubric', () => {
  test('rubrik yoksa boş döner', async () => {
    const res = await getRubric(hoca);
    expect(res.status).toBe(200);
    expect(res.body.rubric).toEqual({ assignmentId, totalPoints: 0, inUse: false, criteria: [] });
  });

  test('eğitmen rubrik kaydeder; sıra ve düzeyler korunur, öğrenci görür', async () => {
    const res = await putRubric(hoca, CRITERIA);
    expect(res.status).toBe(200);
    expect(res.body.rubric).toMatchObject({ assignmentId, totalPoints: 100, inUse: false });
    expect(res.body.rubric.criteria).toHaveLength(2);
    expect(res.body.rubric.criteria[0]).toMatchObject({
      position: 0,
      title: 'İçerik',
      description: 'Gereksinimler eksiksiz mi?',
      maxPoints: 60,
      levels: CRITERIA[0].levels,
    });
    expect(res.body.rubric.criteria[1]).toMatchObject({ position: 1, title: 'Biçim', description: '', levels: [] });

    const student = await getRubric(ali);
    expect(student.status).toBe(200);
    expect(student.body.rubric.criteria.map((c) => c.title)).toEqual(['İçerik', 'Biçim']);
  });

  test('PUT rubriğin tamamını değiştirir; boş dizi kaldırır', async () => {
    await putRubric(hoca, CRITERIA);
    const replaced = await putRubric(hoca, [{ title: 'Tek ölçüt', maxPoints: 100 }]);
    expect(replaced.status).toBe(200);
    expect(replaced.body.rubric.criteria).toHaveLength(1);
    const removed = await putRubric(hoca, []);
    expect(removed.status).toBe(200);
    expect(removed.body.rubric.criteria).toEqual([]);
    const { rowCount } = await pool.query('SELECT 1 FROM rubric_criteria WHERE assignment_id = $1', [assignmentId]);
    expect(rowCount).toBe(0);
  });

  test('ölçüt toplamı azami puana eşit değilse 400', async () => {
    const res = await putRubric(hoca, [{ title: 'A', maxPoints: 50 }, { title: 'B', maxPoints: 40 }]);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('criteria');
  });

  test.each([
    [[{ title: '', maxPoints: 100 }], 'criteria.0.title'],
    [[{ title: 'A', maxPoints: 0 }], 'criteria.0.maxPoints'],
    [[{ title: 'A', maxPoints: 100.555 }], 'criteria.0.maxPoints'],
    [[{ title: 'A', maxPoints: 100, levels: [{ label: 'X', points: 120 }] }], 'criteria.0.levels.0.points'],
    [[{ title: 'A', maxPoints: 100, levels: [{ label: ' ', points: 10 }] }], 'criteria.0.levels.0.label'],
  ])('geçersiz ölçüt 400 döner (%#)', async (criteria, path) => {
    const res = await putRubric(hoca, criteria);
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.path)).toContain(path);
  });

  test('ondalık ölçüt puanları toplanırken kuruş hassasiyeti korunur', async () => {
    const res = await putRubric(hoca, [
      { title: 'A', maxPoints: 33.33 }, { title: 'B', maxPoints: 33.33 }, { title: 'C', maxPoints: 33.34 },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.rubric.totalPoints).toBe(100);
  });

  test('yetki: başka eğitmen 403, öğrenci PUT 403, kayıtsız öğrenci 403, taslakta öğrenci 404, yok 404', async () => {
    expect((await putRubric(hoca2, CRITERIA)).status).toBe(403);
    expect((await putRubric(ali, CRITERIA)).status).toBe(403);
    expect((await getRubric(hoca2)).status).toBe(403);
    expect((await getRubric(dis)).status).toBe(403);
    const draft = await makeAssignment({ published: false });
    expect((await getRubric(ali, draft)).status).toBe(404);
    expect((await getRubric(hoca, draft)).status).toBe(200);
    expect((await getRubric(hoca, 999999999)).status).toBe(404);
    expect((await putRubric(hoca, CRITERIA, 999999999)).status).toBe(404);
    expect((await request(app).get(`/api/assignments/${assignmentId}/rubric`)).status).toBe(401);
  });

  test('rubrikle not girildikten sonra değiştirilemez (409 RUBRIC_IN_USE)', async () => {
    const { body: { rubric } } = await putRubric(hoca, CRITERIA);
    const sid = await makeSubmission(ali);
    const g = await grade(hoca, sid, {
      rubricScores: rubric.criteria.map((c) => ({ criterionId: c.id, points: c.maxPoints })),
    });
    expect(g.status).toBe(201);

    expect((await getRubric(hoca)).body.rubric.inUse).toBe(true);
    const res = await putRubric(hoca, [{ title: 'Yeni', maxPoints: 100 }]);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('RUBRIC_IN_USE');
  });

  test('rubrik varken azami puan toplamdan farklı yapılamaz', async () => {
    await putRubric(hoca, CRITERIA);
    const bad = await request(app).patch(`/api/assignments/${assignmentId}`).set(as(hoca)).send({ maxPoints: 80 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0].path).toBe('maxPoints');
    const same = await request(app).patch(`/api/assignments/${assignmentId}`).set(as(hoca)).send({ maxPoints: 100 });
    expect(same.status).toBe(200);
  });

  test('ödev silinince ölçütler de silinir (CASCADE)', async () => {
    const draft = await makeAssignment({ published: false });
    await putRubric(hoca, CRITERIA, draft);
    expect((await request(app).delete(`/api/assignments/${draft}`).set(as(hoca))).status).toBe(204);
    const { rowCount } = await pool.query('SELECT 1 FROM rubric_criteria WHERE assignment_id = $1', [draft]);
    expect(rowCount).toBe(0);
  });
});

describe('PUT /api/submissions/:id/grade — rubricScores', () => {
  let criteria;
  beforeEach(async () => {
    ({ body: { rubric: { criteria } } } = await putRubric(hoca, CRITERIA));
  });

  const scores = (a, b) => [
    { criterionId: criteria[0].id, points: a, comment: 'İyi analiz' },
    { criterionId: criteria[1].id, points: b },
  ];

  test('puan ölçüt puanlarının toplamıdır; ölçüt puanları notla döner', async () => {
    const sid = await makeSubmission(ali);
    const res = await grade(hoca, sid, { rubricScores: scores(40, 35.5) });
    expect(res.status).toBe(201);
    expect(res.body.grade).toMatchObject({ points: 75.5, latePenaltyApplied: 0, finalPoints: 75.5 });
    expect(res.body.grade.rubricScores).toEqual([
      { criterionId: criteria[0].id, points: 40, comment: 'İyi analiz' },
      { criterionId: criteria[1].id, points: 35.5, comment: '' },
    ]);
  });

  test('geç teslim cezası toplam üzerinden uygulanır', async () => {
    const late = await makeAssignment({ latePenaltyPercent: 10 });
    const { body: { rubric } } = await putRubric(hoca, CRITERIA, late);
    const sid = await makeSubmission(ali, { assignment: late, isLate: true });
    const res = await grade(hoca, sid, {
      rubricScores: [{ criterionId: rubric.criteria[0].id, points: 50 }, { criterionId: rubric.criteria[1].id, points: 30 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.grade).toMatchObject({ points: 80, latePenaltyApplied: 8, finalPoints: 72 });
  });

  test('points de gönderilirse toplamla tutarlı olmalı', async () => {
    const sid = await makeSubmission(ali);
    const bad = await grade(hoca, sid, { points: 90, rubricScores: scores(40, 30) });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0].path).toBe('points');
    expect((await grade(hoca, sid, { points: 70, rubricScores: scores(40, 30) })).status).toBe(201);
  });

  test.each([
    ['ölçüt puanı aşılırsa', (c) => [{ criterionId: c[0].id, points: 61 }, { criterionId: c[1].id, points: 0 }], 'rubricScores.0.points'],
    ['eksik ölçüt', (c) => [{ criterionId: c[0].id, points: 10 }], 'rubricScores'],
    ['başka ölçüt', (c) => [{ criterionId: c[0].id, points: 10 }, { criterionId: 999999999, points: 0 }], 'rubricScores.1.criterionId'],
    ['tekrarlanan ölçüt', (c) => [{ criterionId: c[0].id, points: 10 }, { criterionId: c[0].id, points: 10 }], 'rubricScores.1.criterionId'],
    ['negatif puan', (c) => [{ criterionId: c[0].id, points: -1 }, { criterionId: c[1].id, points: 0 }], 'rubricScores.0.points'],
  ])('%s → 400', async (_name, build, path) => {
    const sid = await makeSubmission(ali);
    const res = await grade(hoca, sid, { rubricScores: build(criteria) });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.path)).toContain(path);
    const { rowCount } = await pool.query('SELECT 1 FROM grades WHERE submission_id = $1', [sid]);
    expect(rowCount).toBe(0);
  });

  test('rubriksiz ödevde rubricScores 400; points ya da rubricScores zorunlu', async () => {
    const plain = await makeAssignment();
    const sid = await makeSubmission(ali, { assignment: plain });
    const res = await grade(hoca, sid, { rubricScores: [{ criterionId: criteria[0].id, points: 10 }] });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('rubricScores');
    expect((await grade(hoca, sid, {})).status).toBe(400);
  });

  test('rubrikli notu yalnız points ile güncellemek ölçüt puanlarını siler', async () => {
    const sid = await makeSubmission(ali);
    await grade(hoca, sid, { rubricScores: scores(40, 30) });
    const res = await grade(hoca, sid, { points: 90 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ previousPoints: 70, grade: { points: 90, rubricScores: [] } });
    const again = await grade(hoca, sid, { rubricScores: scores(60, 40) });
    expect(again.status).toBe(200);
    expect(again.body.grade.points).toBe(100);
    expect(again.body.grade.rubricScores).toHaveLength(2);
  });

  test('rubriksiz ödevde davranış değişmez', async () => {
    const plain = await makeAssignment();
    const sid = await makeSubmission(ali, { assignment: plain });
    const res = await grade(hoca, sid, { points: 55 });
    expect(res.status).toBe(201);
    expect(res.body.grade).toMatchObject({ points: 55, finalPoints: 55, rubricScores: [] });
  });

  test('öğrenci kendi ölçüt puanlarını, eğitmen listede tüm puanları görür', async () => {
    const sAli = await makeSubmission(ali);
    const sVeli = await makeSubmission(veli);
    await grade(hoca, sAli, { rubricScores: scores(50, 20) });
    await grade(hoca, sVeli, { rubricScores: scores(10, 5) });

    const mine = await request(app).get(`/api/assignments/${assignmentId}/my-submissions`).set(as(ali));
    expect(mine.status).toBe(200);
    expect(mine.body.items[0].grade.points).toBe(70);
    expect(mine.body.items[0].grade.rubricScores.map((s) => s.points)).toEqual([50, 20]);

    const list = await request(app).get(`/api/assignments/${assignmentId}/submissions`).set(as(hoca));
    const byStudent = Object.fromEntries(list.body.items.map((i) => [i.student.id, i.grade]));
    expect(byStudent[ali.id].rubricScores.map((s) => s.points)).toEqual([50, 20]);
    expect(byStudent[veli.id].rubricScores.map((s) => s.points)).toEqual([10, 5]);
  });

  test('not silinince (teslim silinince) ölçüt puanları da silinir', async () => {
    const sid = await makeSubmission(ali);
    const { body } = await grade(hoca, sid, { rubricScores: scores(40, 30) });
    await pool.query('DELETE FROM submissions WHERE id = $1', [sid]);
    const { rowCount } = await pool.query('SELECT 1 FROM grade_rubric_scores WHERE grade_id = $1', [body.grade.id]);
    expect(rowCount).toBe(0);
  });
});
