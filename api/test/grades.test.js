// Notlandırma ve geri bildirim uçları (#22). Gerçek veritabanı gerekir.
// Test verisi doğrudan SQL ile kurulur; her test kendi dersini oluşturur, seed'e dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');

const DOMAIN = '@grades-test.local';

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
// Notlar geri verme akışından önceki davranışla (not hemen öğrenciye açılır) test edilir
const grade = (user, submissionId, points) => request(app)
  .put(`/api/submissions/${submissionId}/grade`).set(as(user)).send({ points, returnNow: true });

let hoca; let hoca2; let ali; let veli; let courseId; let assignmentId;

async function makeSubmission(student, { version = 1, isLate = false, assignment = assignmentId } = {}) {
  const { rows: [row] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id, version, is_late) VALUES ($1, $2, $3, $4) RETURNING id',
    [assignment, student.id, version, isLate],
  );
  return row.id;
}

async function makeAssignment(over = {}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, max_points, late_policy, late_window_hours,
                              late_penalty_percent, is_published)
     VALUES ($1, $2, now() + interval '7 days', $3, $4, $5, $6, TRUE) RETURNING id`,
    [courseId, over.title || 'Ödev 1', over.maxPoints || 100,
      over.latePolicy || 'closed', over.lateWindowHours || 0, over.latePenaltyPercent || 0],
  );
  return row.id;
}

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('GR101', 'Not dersi', '2026 Güz', $1, 'GR101XXX') RETURNING id`,
    [hoca.id],
  );
  courseId = c.id;
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)', [courseId, ali.id, veli.id]);
  assignmentId = await makeAssignment({ latePolicy: 'penalty', lateWindowHours: 24, latePenaltyPercent: 10 });
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('PUT /api/submissions/:id/grade', () => {
  test('ilk not 201 ve previousPoints null; güncelleme 200 ve önceki puanı döner', async () => {
    const sid = await makeSubmission(ali);
    const first = await grade(hoca, sid, 60);
    expect(first.status).toBe(201);
    expect(first.body.previousPoints).toBeNull();
    expect(first.body.grade).toMatchObject({
      submissionId: sid,
      points: 60,
      latePenaltyApplied: 0,
      finalPoints: 60,
      gradedBy: { id: hoca.id, fullName: 'hoca' },
    });
    expect(typeof first.body.grade.points).toBe('number');
    expect(first.body.grade.gradedAt).toMatch(/Z$/);

    const second = await grade(hoca, sid, 90);
    expect(second.status).toBe(200);
    expect(second.body.previousPoints).toBe(60);
    expect(second.body.grade).toMatchObject({ id: first.body.grade.id, points: 90, finalPoints: 90 });

    const { rows } = await pool.query('SELECT created_at, updated_at FROM grades WHERE submission_id = $1', [sid]);
    expect(rows).toHaveLength(1); // teslim başına tek not
    expect(rows[0].updated_at.getTime()).toBeGreaterThanOrEqual(rows[0].created_at.getTime());
  });

  test('geç teslimde ceza hesaplanır: 80 puan, %10 → 8 ceza, 72 final', async () => {
    const sid = await makeSubmission(ali, { isLate: true });
    const res = await grade(hoca, sid, 80);
    expect(res.status).toBe(201);
    expect(res.body.grade).toMatchObject({ points: 80, latePenaltyApplied: 8, finalPoints: 72 });
  });

  test('ondalıklı puanda ceza 2 ondalığa yuvarlanır', async () => {
    const sid = await makeSubmission(ali, { isLate: true });
    const res = await grade(hoca, sid, 77.55);
    expect(res.body.grade).toMatchObject({ points: 77.55, latePenaltyApplied: 7.76, finalPoints: 69.79 });
  });

  test('puan maxPoints üstündeyse 400 (path points)', async () => {
    const sid = await makeSubmission(ali);
    const res = await grade(hoca, sid, 100.5);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('points');
    expect((await grade(hoca, sid, 100)).status).toBe(201); // sınır geçerli
  });

  test.each([
    ['negatif', -1],
    ['üç ondalık', 80.123],
    ['metin', '80'],
    ['boş', undefined],
  ])('geçersiz puan (%s) 400 verir', async (_, value) => {
    const sid = await makeSubmission(ali);
    const res = await request(app).put(`/api/submissions/${sid}/grade`).set(as(hoca)).send({ points: value });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('eski sürüme not 409 NOT_LATEST_VERSION verir', async () => {
    const v1 = await makeSubmission(ali, { version: 1 });
    const v2 = await makeSubmission(ali, { version: 2 });
    const res = await grade(hoca, v1, 50);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_LATEST_VERSION');
    expect((await grade(hoca, v2, 50)).status).toBe(201);
  });

  test('başka dersin eğitmeni 403, öğrenci 403, olmayan teslim 404, token yoksa 401', async () => {
    const sid = await makeSubmission(ali);
    expect((await grade(hoca2, sid, 50)).status).toBe(403);
    expect((await grade(ali, sid, 50)).status).toBe(403);
    expect((await grade(hoca, 999999999, 50)).status).toBe(404);
    expect((await request(app).put(`/api/submissions/${sid}/grade`).send({ points: 5 })).status).toBe(401);
    expect((await request(app).put('/api/submissions/abc/grade').set(as(hoca)).send({ points: 5 })).status).toBe(400);
  });

  test('not girilince öğrenciye grade_posted bildirimi oluşur', async () => {
    const sid = await makeSubmission(ali);
    await grade(hoca, sid, 70);
    const { rows } = await pool.query(
      `SELECT user_id, title FROM notifications WHERE kind = 'grade_posted' AND related_id = $1`,
      [sid],
    );
    expect(rows).toEqual([{ user_id: ali.id, title: 'Notunuz girildi: Ödev 1' }]);
  });

  test('başarısız istekte bildirim oluşmaz', async () => {
    const sid = await makeSubmission(ali);
    await grade(hoca2, sid, 70);
    const { rowCount } = await pool.query(`SELECT 1 FROM notifications WHERE kind = 'grade_posted' AND related_id = $1`, [sid]);
    expect(rowCount).toBe(0);
  });
});

describe('feedback', () => {
  let gradeId;
  beforeEach(async () => {
    const sid = await makeSubmission(ali);
    gradeId = (await grade(hoca, sid, 70)).body.grade.id;
  });

  const post = (user, id, body) => request(app).post(`/api/grades/${id}/feedback`).set(as(user)).send({ body });
  const list = (user, id) => request(app).get(`/api/grades/${id}/feedback`).set(as(user));

  test('eğitmen yazar, öğrenci cevaplar; liste eskiden yeniye sıralıdır', async () => {
    const first = await post(hoca, gradeId, 'Kullanım senaryoları eksik.');
    expect(first.status).toBe(201);
    expect(first.body.feedback).toMatchObject({
      gradeId,
      body: 'Kullanım senaryoları eksik.',
      author: { id: hoca.id, fullName: 'hoca', role: 'instructor' },
    });
    expect((await post(ali, gradeId, 'Teşekkürler, düzelteceğim.')).status).toBe(201);

    const res = await list(ali, gradeId);
    expect(res.status).toBe(200);
    expect(res.body.items.map((f) => f.author.role)).toEqual(['instructor', 'student']);
    expect((await list(hoca, gradeId)).body.items).toHaveLength(2);
  });

  test('başka öğrenci ve başka dersin eğitmeni 403, olmayan not 404', async () => {
    expect((await list(veli, gradeId)).status).toBe(403);
    expect((await post(veli, gradeId, 'merhaba')).status).toBe(403);
    expect((await list(hoca2, gradeId)).status).toBe(403);
    expect((await post(hoca2, gradeId, 'merhaba')).status).toBe(403);
    expect((await list(hoca, 999999999)).status).toBe(404);
    expect((await post(hoca, 999999999, 'merhaba')).status).toBe(404);
  });

  test('boş ve 2000 karakteri aşan gövde 400 verir; 2000 karakter geçerlidir', async () => {
    for (const body of ['', '   ', 'a'.repeat(2001)]) {
      const res = await post(hoca, gradeId, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await post(hoca, gradeId, 'a'.repeat(2000))).status).toBe(201);
    expect((await request(app).post(`/api/grades/${gradeId}/feedback`).set(as(hoca)).send({})).status).toBe(400);
  });
});
