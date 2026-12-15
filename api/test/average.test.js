// Dinamik ortalama (#23): student_course_average görünümü ve GET /api/courses/:id/my-average.
// Veri doğrudan SQL ile kurulur; her test kendi dersini oluşturur, seed'e dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const {
  getStudentAverage, getClassAverage, getCourseAverages,
} = require('../src/services/average');

const DOMAIN = '@average-test.local';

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
const myAverage = (user, id = courseId) => request(app).get(`/api/courses/${id}/my-average`).set(as(user));

let hoca; let ali; let veli; let dis; let courseId;

async function addAssignment({
  title = 'Ödev', weight = 20, maxPoints = 100, published = true, missingZero = true, dueDays = 7,
} = {}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, weight, max_points, missing_counts_as_zero, is_published)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, $4, $5, $6, $7) RETURNING id`,
    [courseId, title, String(dueDays), weight, maxPoints, missingZero, published],
  );
  return row.id;
}

async function addSubmission(assignmentId, student, { version = 1, isLate = false } = {}) {
  const { rows: [row] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id, version, is_late) VALUES ($1, $2, $3, $4) RETURNING id',
    [assignmentId, student.id, version, isLate],
  );
  return row.id;
}

async function setGrade(submissionId, points, penalty = 0) {
  await pool.query(
    `INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (submission_id) DO UPDATE SET points = EXCLUDED.points,
       late_penalty_applied = EXCLUDED.late_penalty_applied`,
    [submissionId, points, penalty, hoca.id],
  );
}

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  dis = await createUser('dis', 'student');
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('AV101', 'Ortalama dersi', '2026 Güz', $1, 'AV101XXX') RETURNING id`,
    [hoca.id],
  );
  courseId = c.id;
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)', [courseId, ali.id, veli.id]);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('GET /api/courses/:id/my-average', () => {
  test('not 60 → 90 olunca ortalama aynı istekte değişir', async () => {
    const a = await addAssignment({ weight: 20 });
    const sid = await addSubmission(a, ali);
    await setGrade(sid, 60);
    const first = await myAverage(ali);
    expect(first.status).toBe(200);
    expect(first.body.average).toBe(60);
    expect(typeof first.body.average).toBe('number');

    await setGrade(sid, 90);
    expect((await myAverage(ali)).body.average).toBe(90);
  });

  test('yanıt biçimi: courseId, classAverage ve items (dueAt artan, yalnızca yayındakiler)', async () => {
    const late = await addAssignment({ title: 'Geç', dueDays: 10, weight: 30 });
    const early = await addAssignment({ title: 'Erken', dueDays: 3, weight: 10, maxPoints: 50 });
    await addAssignment({ title: 'Taslak', published: false });
    const sid = await addSubmission(early, ali, { isLate: true });
    await setGrade(sid, 40, 4); // final 36/50 = %72
    const res = await myAverage(ali);
    expect(res.body).toMatchObject({ courseId, average: 18, classAverage: 9 });
    // Erken: %72 (ağırlık 10), Geç: notsuz → 0 (ağırlık 30): (72×10 + 0×30) / 40 = 18
    // veli hiç teslim etmedi → 0; sınıf ortalaması (18 + 0) / 2 = 9
    expect(res.body.items.map((i) => i.title)).toEqual(['Erken', 'Geç']);
    expect(res.body.items[0]).toMatchObject({
      assignmentId: early,
      weight: 10,
      maxPoints: 50,
      status: 'late',
      grade: { points: 40, latePenaltyApplied: 4, finalPoints: 36 },
      countsInAverage: true,
    });
    expect(res.body.items[1]).toMatchObject({ assignmentId: late, status: 'missing', grade: null });
  });

  test('geç ceza finalPoints\'e yansır ve ortalamayı düşürür', async () => {
    const a = await addAssignment();
    const sid = await addSubmission(a, ali, { isLate: true });
    await setGrade(sid, 80, 8);
    const res = await myAverage(ali);
    expect(res.body.average).toBe(72);
    expect(res.body.items[0].grade).toMatchObject({ points: 80, latePenaltyApplied: 8, finalPoints: 72 });
  });

  test('ağırlık 10 olan yeni ödev yayınlanınca ortalama değişir (missingCountsAsZero açık)', async () => {
    const a = await addAssignment({ weight: 10 });
    await setGrade(await addSubmission(a, ali), 80);
    expect((await myAverage(ali)).body.average).toBe(80);
    await addAssignment({ weight: 10, missingZero: true });
    // (80×10 + 0×10) / 20
    expect((await myAverage(ali)).body.average).toBe(40);
  });

  test('ağırlık 10 olan yeni ödev yayınlanınca ortalama değişmez (missingCountsAsZero kapalı)', async () => {
    const a = await addAssignment({ weight: 10 });
    await setGrade(await addSubmission(a, ali), 80);
    await addAssignment({ weight: 10, missingZero: false });
    const res = await myAverage(ali);
    expect(res.body.average).toBe(80);
    expect(res.body.items.map((i) => i.countsInAverage)).toEqual([true, false]);
  });

  test('taslak ödev ortalamaya girmez, yayınlanınca girer', async () => {
    const a = await addAssignment({ weight: 10 });
    await setGrade(await addSubmission(a, ali), 100);
    const draft = await addAssignment({ weight: 10, published: false });
    expect((await myAverage(ali)).body.average).toBe(100);
    await pool.query('UPDATE assignments SET is_published = TRUE WHERE id = $1', [draft]);
    expect((await myAverage(ali)).body.average).toBe(50);
  });

  test('not silinince ortalama değişir', async () => {
    const a1 = await addAssignment({ weight: 10, missingZero: false });
    const a2 = await addAssignment({ weight: 10, missingZero: false });
    await setGrade(await addSubmission(a1, ali), 100);
    await setGrade(await addSubmission(a2, ali), 50);
    expect((await myAverage(ali)).body.average).toBe(75);
    await pool.query('DELETE FROM grades WHERE submission_id IN (SELECT id FROM submissions WHERE assignment_id = $1)', [a2]);
    expect((await myAverage(ali)).body.average).toBe(100);
  });

  test('eski sürümün notu ortalamaya girmez; yalnızca son sürüm sayılır', async () => {
    const a = await addAssignment({ weight: 10 });
    const v1 = await addSubmission(a, ali, { version: 1 });
    await setGrade(v1, 100);
    expect((await myAverage(ali)).body.average).toBe(100);
    await addSubmission(a, ali, { version: 2 }); // notsuz yeni sürüm
    const res = await myAverage(ali);
    expect(res.body.average).toBe(0); // notsuz ve sayılan → 0
    expect(res.body.items[0]).toMatchObject({ status: 'submitted', grade: null });
  });

  test('hiç sayılan ödev yoksa average null olur', async () => {
    expect((await myAverage(ali)).body).toMatchObject({ average: null, classAverage: null, items: [] });
    await addAssignment({ missingZero: false }); // yayında ama notsuz ve sayılmayan
    expect((await myAverage(ali)).body.average).toBeNull();
  });

  test('sınıf ortalaması ortalaması null olmayan öğrencilerden hesaplanır', async () => {
    const a = await addAssignment({ weight: 10, missingZero: false });
    await setGrade(await addSubmission(a, ali), 70);
    // veli'nin sayılan ödevi yok → average null, sınıf ortalamasına girmez
    expect(await getStudentAverage(pool, courseId, veli.id)).toBeNull();
    expect(await getClassAverage(pool, courseId)).toBe(70);
    await setGrade(await addSubmission(a, veli), 91);
    expect(await getClassAverage(pool, courseId)).toBe(80.5);
    const all = await getCourseAverages(pool, courseId);
    expect(all.map((s) => [s.fullName, s.average])).toEqual([['ali', 70], ['veli', 91]]);
  });

  test('ders öğrencisi yoksa sınıf ortalaması null', async () => {
    await pool.query('DELETE FROM enrollments WHERE course_id = $1', [courseId]);
    expect(await getClassAverage(pool, courseId)).toBeNull();
    expect(await getCourseAverages(pool, courseId)).toEqual([]);
  });

  test('eğitmen 403, kayıtsız öğrenci 403, olmayan ders 404, token yoksa 401', async () => {
    expect((await myAverage(hoca)).status).toBe(403);
    expect((await myAverage(dis)).status).toBe(403);
    expect((await myAverage(ali, 999999999)).status).toBe(404);
    expect((await request(app).get(`/api/courses/${courseId}/my-average`)).status).toBe(401);
    expect((await myAverage(ali, 'abc')).status).toBe(400);
  });
});
