// Notları geri verme akışı: taslak not, tekli/toplu geri verme, öğrenci görünürlüğü ve ortalama.
// Test verisi doğrudan SQL ile kurulur; her test kendi dersini oluşturur, seed'e dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');

const DOMAIN = '@grade-return-test.local';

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
const grade = (user, sid, body) => request(app).put(`/api/submissions/${sid}/grade`).set(as(user)).send(body);
const returnOne = (user, sid) => request(app).post(`/api/submissions/${sid}/return`).set(as(user));
const returnAll = (user, body, id = assignmentId) => request(app)
  .post(`/api/assignments/${id}/return-grades`).set(as(user)).send(body);
const mySubs = (user, id = assignmentId) => request(app).get(`/api/assignments/${id}/my-submissions`).set(as(user));
const myAverage = (user) => request(app).get(`/api/courses/${courseId}/my-average`).set(as(user));
const list = (user, filter = 'all') => request(app)
  .get(`/api/assignments/${assignmentId}/submissions?filter=${filter}`).set(as(user));

async function notifCount(sid) {
  const { rows: [r] } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM notifications WHERE kind = 'grade_posted' AND related_id = $1`,
    [sid],
  );
  return r.n;
}

let hoca; let hoca2; let ali; let veli; let courseId; let assignmentId;

async function makeSubmission(student, { version = 1, assignment = assignmentId } = {}) {
  const { rows: [row] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id, version) VALUES ($1, $2, $3) RETURNING id',
    [assignment, student.id, version],
  );
  return row.id;
}

async function makeAssignment(title = 'Ödev 1') {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, max_points, weight, missing_counts_as_zero, is_published)
     VALUES ($1, $2, now() + interval '7 days', 100, 10, FALSE, TRUE) RETURNING id`,
    [courseId, title],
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
     VALUES ('RT101', 'Geri verme dersi', '2026 Güz', $1, 'RT101XXX') RETURNING id`,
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

describe('taslak not', () => {
  test('returnNow olmadan kaydedilen not taslaktır: bildirim yok, öğrenci görmez, ortalamaya girmez', async () => {
    const sid = await makeSubmission(ali);
    const res = await grade(hoca, sid, { points: 80 });
    expect(res.status).toBe(201);
    expect(res.body.grade).toMatchObject({ points: 80, returnedAt: null });
    expect(await notifCount(sid)).toBe(0);

    const mine = await mySubs(ali);
    expect(mine.status).toBe(200);
    expect(mine.body.items[0].grade).toBeNull();

    const avg = await myAverage(ali);
    expect(avg.body.average).toBeNull();
    expect(avg.body.classAverage).toBeNull();
    expect(avg.body.items[0]).toMatchObject({ grade: null, countsInAverage: false });

    // Geri bildirim de not geri verilene kadar öğrenciye kapalı (varlığı sızdırılmaz)
    const gid = res.body.grade.id;
    expect((await request(app).get(`/api/grades/${gid}/feedback`).set(as(ali))).status).toBe(404);
    expect((await request(app).post(`/api/grades/${gid}/feedback`).set(as(ali)).send({ body: 'x' })).status).toBe(404);
    expect((await request(app).post(`/api/grades/${gid}/feedback`).set(as(hoca)).send({ body: 'Taslak yorum' })).status).toBe(201);
    expect((await request(app).get(`/api/grades/${gid}/feedback`).set(as(veli))).status).toBe(403);
  });

  test('eğitmen listesi taslak durumunu gösterir; filter=draft yalnızca taslakları döner', async () => {
    const sAli = await makeSubmission(ali);
    const sVeli = await makeSubmission(veli);
    await grade(hoca, sAli, { points: 70 });
    await grade(hoca, sVeli, { points: 90, returnNow: true });

    const all = await list(hoca);
    const byStudent = Object.fromEntries(all.body.items.map((i) => [i.student.id, i.grade]));
    expect(byStudent[ali.id].returnedAt).toBeNull();
    expect(byStudent[veli.id].returnedAt).toMatch(/Z$/);

    const drafts = await list(hoca, 'draft');
    expect(drafts.status).toBe(200);
    expect(drafts.body.items.map((i) => i.student.id)).toEqual([ali.id]);
  });

  test('ders istatistiği taslakları notlanan sayar, geri verilenleri ayrıca sayar', async () => {
    const sAli = await makeSubmission(ali);
    const sVeli = await makeSubmission(veli);
    await grade(hoca, sAli, { points: 70 });
    await grade(hoca, sVeli, { points: 90, returnNow: true });
    const res = await request(app).get(`/api/courses/${courseId}/stats`).set(as(hoca));
    expect(res.body.assignments[0]).toMatchObject({ gradedCount: 2, returnedCount: 1 });
    expect(res.body.classAverage).toBe(90); // yalnızca geri verilmiş not
  });

  test('not çizelgesi CSV taslak notu yazar; Ortalama sütunu yalnızca geri verilmiş notlarla hesaplanır', async () => {
    const sAli = await makeSubmission(ali);
    await grade(hoca, sAli, { points: 70 });
    const res = await request(app).get(`/api/courses/${courseId}/gradebook.csv`).set(as(hoca));
    const aliLine = res.text.split('\r\n').find((l) => l.startsWith('ali;'));
    expect(aliLine).toBe(`ali;ali${DOMAIN};70;`);
  });

  test('taslak not yeniden notlanınca taslak kalır ve bildirim gitmez', async () => {
    const sid = await makeSubmission(ali);
    await grade(hoca, sid, { points: 50 });
    const again = await grade(hoca, sid, { points: 60 });
    expect(again.status).toBe(200);
    expect(again.body.grade.returnedAt).toBeNull();
    expect(await notifCount(sid)).toBe(0);
  });

  test('returnNow: true not kaydedip hemen geri verir ve bildirim gönderir', async () => {
    const sid = await makeSubmission(ali);
    const res = await grade(hoca, sid, { points: 85, returnNow: true });
    expect(res.status).toBe(201);
    expect(res.body.grade.returnedAt).toMatch(/Z$/);
    expect(await notifCount(sid)).toBe(1);
    expect((await mySubs(ali)).body.items[0].grade).toMatchObject({ points: 85 });
    expect((await myAverage(ali)).body.average).toBe(85);
  });

  test('returnNow boolean olmalı', async () => {
    const sid = await makeSubmission(ali);
    const res = await grade(hoca, sid, { points: 85, returnNow: 'evet' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('returnNow');
  });

  test('geri verilmiş not yeniden notlanınca geri verilmiş kalır ve öğrenci yeniden bilgilendirilir', async () => {
    const sid = await makeSubmission(ali);
    const first = await grade(hoca, sid, { points: 60, returnNow: true });
    const again = await grade(hoca, sid, { points: 75 });
    expect(again.status).toBe(200);
    expect(again.body.grade.returnedAt).toBe(first.body.grade.returnedAt);
    expect(await notifCount(sid)).toBe(2);
    expect((await mySubs(ali)).body.items[0].grade.points).toBe(75);
  });

  test('doğrudan SQL ile eklenen not (eski veri) geri verilmiş sayılır', async () => {
    const sid = await makeSubmission(ali);
    await pool.query('INSERT INTO grades (submission_id, points, graded_by) VALUES ($1, 40, $2)', [sid, hoca.id]);
    expect((await mySubs(ali)).body.items[0].grade).toMatchObject({ points: 40 });
  });
});

describe('POST /api/submissions/:id/return', () => {
  test('taslak notu geri verir; ikinci çağrı bir şey değiştirmez ve tekrar bildirim göndermez', async () => {
    const sid = await makeSubmission(ali);
    await grade(hoca, sid, { points: 80 });
    const res = await returnOne(hoca, sid);
    expect(res.status).toBe(200);
    expect(res.body.grade).toMatchObject({ submissionId: sid, points: 80, rubricScores: [] });
    expect(res.body.grade.returnedAt).toMatch(/Z$/);
    expect(await notifCount(sid)).toBe(1);

    const { rows: [g] } = await pool.query('SELECT returned_by FROM grades WHERE submission_id = $1', [sid]);
    expect(g.returned_by).toBe(hoca.id);

    const again = await returnOne(hoca, sid);
    expect(again.status).toBe(200);
    expect(again.body.grade.returnedAt).toBe(res.body.grade.returnedAt);
    expect(await notifCount(sid)).toBe(1);

    expect((await mySubs(ali)).body.items[0].grade).toMatchObject({ points: 80 });
    expect((await myAverage(ali)).body.average).toBe(80);
  });

  test('notsuz teslim 409 NOT_GRADED, eski sürüm 409 NOT_LATEST_VERSION', async () => {
    const v1 = await makeSubmission(ali);
    expect((await returnOne(hoca, v1)).body.error.code).toBe('NOT_GRADED');
    await grade(hoca, v1, { points: 50 });
    await makeSubmission(ali, { version: 2 });
    const res = await returnOne(hoca, v1);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_LATEST_VERSION');
    expect(await notifCount(v1)).toBe(0);
  });

  test('başka eğitmen ve öğrenci 403, olmayan teslim 404, geçersiz kimlik 400, token yoksa 401', async () => {
    const sid = await makeSubmission(ali);
    await grade(hoca, sid, { points: 50 });
    expect((await returnOne(hoca2, sid)).status).toBe(403);
    expect((await returnOne(ali, sid)).status).toBe(403);
    expect((await returnOne(hoca, 999999999)).status).toBe(404);
    expect((await returnOne(hoca, 'abc')).status).toBe(400);
    expect((await request(app).post(`/api/submissions/${sid}/return`)).status).toBe(401);
    expect(await notifCount(sid)).toBe(0);
  });
});

describe('POST /api/assignments/:id/return-grades', () => {
  test('tüm taslak notları geri verir; zaten geri verilmiş ve notsuz teslimler atlanır', async () => {
    const sAli = await makeSubmission(ali);
    const sVeli = await makeSubmission(veli);
    await grade(hoca, sAli, { points: 70 });
    await grade(hoca, sVeli, { points: 90, returnNow: true });

    const res = await returnAll(hoca, {});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ returnedCount: 1, submissionIds: [sAli] });
    expect(await notifCount(sAli)).toBe(1);
    expect(await notifCount(sVeli)).toBe(1);

    const empty = await returnAll(hoca);
    expect(empty.body).toEqual({ returnedCount: 0, submissionIds: [] });
    expect((await list(hoca, 'draft')).body.items).toEqual([]);
  });

  test('submissionIds verilirse yalnızca onlar; başka ödevin teslimleri atlanır', async () => {
    const other = await makeAssignment('Ödev 2');
    const sAli = await makeSubmission(ali);
    const sVeli = await makeSubmission(veli);
    const sOther = await makeSubmission(ali, { assignment: other });
    for (const sid of [sAli, sVeli, sOther]) await grade(hoca, sid, { points: 60 });

    const res = await returnAll(hoca, { submissionIds: [sVeli, sOther] });
    expect(res.body).toEqual({ returnedCount: 1, submissionIds: [sVeli] });
    expect((await mySubs(veli)).body.items[0].grade).toMatchObject({ points: 60 });
    expect((await mySubs(ali)).body.items[0].grade).toBeNull();
    expect((await mySubs(ali, other)).body.items[0].grade).toBeNull();
  });

  test('eski sürümdeki taslak not geri verilmez', async () => {
    const v1 = await makeSubmission(ali);
    await grade(hoca, v1, { points: 50 });
    await makeSubmission(ali, { version: 2 });
    expect((await returnAll(hoca, {})).body.returnedCount).toBe(0);
  });

  test('geçersiz gövde 400; başka eğitmen ve öğrenci 403; olmayan ödev 404', async () => {
    const sid = await makeSubmission(ali);
    await grade(hoca, sid, { points: 50 });
    expect((await returnAll(hoca, { submissionIds: 'hepsi' })).status).toBe(400);
    expect((await returnAll(hoca, { submissionIds: [0] })).status).toBe(400);
    expect((await returnAll(hoca2, {})).status).toBe(403);
    expect((await returnAll(ali, {})).status).toBe(403);
    expect((await returnAll(hoca, {}, 999999999)).status).toBe(404);
    expect(await notifCount(sid)).toBe(0);
  });
});
