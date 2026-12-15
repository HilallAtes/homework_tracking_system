// Rapor uçları (#28): GET /api/courses/:id/stats ve /gradebook.csv. Gerçek veritabanı gerekir.
// Veri doğrudan SQL ile kurulur; her test kendi dersini oluşturur, seed'e dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { buildDistribution, csvText, csvNumber } = require('../src/services/reports');

const DOMAIN = '@reports-test.local';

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

async function createUser(name, role, fullName = name) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, 'h', $3) RETURNING id, email, full_name, role, is_active, created_at`,
    [`${name}${DOMAIN}`, fullName, role],
  );
  return { ...row, token: signToken(row).token };
}

const as = (u) => ({ Authorization: `Bearer ${u.token}` });
const stats = (u, id = courseId) => request(app).get(`/api/courses/${id}/stats`).set(as(u));
const csv = (u, id = courseId) => request(app).get(`/api/courses/${id}/gradebook.csv`).set(as(u))
  .buffer(true).parse((res, cb) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { data += c; });
    res.on('end', () => cb(null, data));
  });

let hoca; let hoca2; let ali; let can; let courseId;

async function addAssignment({ title = 'Ödev', weight = 10, dueDays = -2, published = true } = {}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, weight, is_published)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, $4, $5) RETURNING id`,
    [courseId, title, String(dueDays), weight, published],
  );
  return row.id;
}

async function submitAndGrade(assignmentId, student, points, { isLate = false, penalty = 0 } = {}) {
  const { rows: [s] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id, is_late) VALUES ($1, $2, $3) RETURNING id',
    [assignmentId, student.id, isLate],
  );
  if (points !== null) {
    await pool.query(
      'INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by) VALUES ($1, $2, $3, $4)',
      [s.id, points, penalty, hoca.id],
    );
  }
}

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student', 'Ali Yılmaz');
  can = await createUser('can', 'student', 'Çağla Öz');
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('RP101', 'Rapor dersi', '2026 Güz', $1, 'RP101XXX') RETURNING id`,
    [hoca.id],
  );
  courseId = c.id;
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)', [courseId, ali.id, can.id]);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('GET /api/courses/:id/stats', () => {
  test('teslim oranı, not dağılımı ve teslim etmeyenler', async () => {
    const a1 = await addAssignment({ title: 'Ödev 1', dueDays: -5 });
    const a2 = await addAssignment({ title: 'Ödev 2', dueDays: -1 });
    await addAssignment({ title: 'Gelecek', dueDays: 5 });
    await addAssignment({ title: 'Taslak', dueDays: -3, published: false });
    await submitAndGrade(a1, ali, 95);
    await submitAndGrade(a1, can, 40, { isLate: true, penalty: 4 }); // final 36
    await submitAndGrade(a2, ali, null); // teslim var, not yok

    const res = await stats(hoca);
    expect(res.status).toBe(200);
    expect(res.body.studentCount).toBe(2);

    expect(res.body.assignments.map((a) => a.title)).toEqual(['Ödev 1', 'Ödev 2', 'Gelecek']);
    expect(res.body.assignments[0]).toMatchObject({
      submittedCount: 2, lateCount: 1, missingCount: 0, submissionRate: 1,
    });
    expect(res.body.assignments[1]).toMatchObject({
      submittedCount: 1, lateCount: 0, missingCount: 1, submissionRate: 0.5,
    });

    // Ortalamalar: ali 95×10/30 = 31,67 ; çağla 36×10/30 = 12 ; sınıf (31,67 + 12) / 2 = 21,84
    const dist = res.body.gradeDistribution;
    expect(dist).toHaveLength(10);
    expect(dist[0]).toEqual({ min: 0, max: 10, count: 0 });
    expect(dist[1]).toEqual({ min: 10, max: 20, count: 1 });
    expect(dist[3]).toEqual({ min: 30, max: 40, count: 1 });
    expect(dist.reduce((n, b) => n + b.count, 0)).toBe(2);
    expect(res.body.classAverage).toBe(21.84);

    // Yalnızca süresi geçmiş ödevler; gelecek ve taslak yok
    expect(res.body.missingSubmissions).toEqual([{
      assignmentId: a2,
      title: 'Ödev 2',
      students: [{ id: can.id, fullName: 'Çağla Öz', email: can.email }],
    }]);
  });

  test('ek süresi dolmamış öğrenci teslim etmeyenlere girmez', async () => {
    const a = await addAssignment({ dueDays: -2 });
    await pool.query(
      `INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1, $2, now() + interval '3 days')`,
      [a, ali.id],
    );
    const res = await stats(hoca);
    expect(res.body.missingSubmissions[0].students.map((s) => s.id)).toEqual([can.id]);
  });

  test('öğrenci yokken dağılım yine 10 aralık, oran 0 ve ortalama null', async () => {
    await pool.query('DELETE FROM enrollments WHERE course_id = $1', [courseId]);
    await addAssignment();
    const res = await stats(hoca);
    expect(res.body.studentCount).toBe(0);
    expect(res.body.classAverage).toBeNull();
    expect(res.body.assignments[0]).toMatchObject({ submittedCount: 0, missingCount: 0, submissionRate: 0 });
    expect(res.body.gradeDistribution).toHaveLength(10);
    expect(res.body.gradeDistribution.every((b) => b.count === 0)).toBe(true);
    expect(res.body.missingSubmissions).toEqual([]);
  });

  test('ortalama 100 son aralığa [90,100] girer, null ortalama sayılmaz', () => {
    const d = buildDistribution([100, 90, 89.99, 0, null]);
    expect(d[9].count).toBe(2);
    expect(d[8].count).toBe(1);
    expect(d[0].count).toBe(1);
    expect(d.reduce((n, b) => n + b.count, 0)).toBe(4);
  });

  test('öğrenci 403, başka dersin eğitmeni 403, olmayan ders 404, token yoksa 401', async () => {
    expect((await stats(ali)).status).toBe(403);
    expect((await stats(hoca2)).status).toBe(403);
    expect((await stats(hoca, 999999999)).status).toBe(404);
    expect((await request(app).get(`/api/courses/${courseId}/stats`)).status).toBe(401);
    expect((await stats(hoca, 'abc')).status).toBe(400);
  });
});

describe('GET /api/courses/:id/gradebook.csv', () => {
  test('BOM, başlık satırı, virgüllü ondalık ve Türkçe karakterler', async () => {
    const a1 = await addAssignment({ title: 'Ödev 1 — Gereksinim Analizi', weight: 10 });
    const a2 = await addAssignment({ title: 'Ödev 2', weight: 10, dueDays: -1 });
    await submitAndGrade(a1, ali, 80, { isLate: true, penalty: 8 }); // final 72
    await submitAndGrade(a2, ali, 90.5);
    await submitAndGrade(a1, can, 60);

    const res = await csv(hoca);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="RP101-not-cizelgesi.csv"');
    const text = res.body;
    expect(text.charCodeAt(0)).toBe(0xfeff);

    const lines = text.slice(1).split('\r\n');
    expect(lines[0]).toBe('Ad Soyad;E-posta;Ödev 1 — Gereksinim Analizi;Ödev 2;Ortalama');
    // Ada göre sıralı: Ali Yılmaz, Çağla Öz (Türkçe karakter korunur)
    expect(lines[1]).toBe(`Ali Yılmaz;${ali.email};72;90,5;81,25`);
    expect(lines[2]).toBe(`Çağla Öz;${can.email};60;;30`);
    expect(lines[3]).toBe('');
  });

  test('CSV özel karakterler ve formül enjeksiyonu', () => {
    expect(csvText('a;b')).toBe('"a;b"');
    expect(csvText('Ali "Veli"')).toBe('"Ali ""Veli"""');
    expect(csvText('iki\nsatır')).toBe('"iki\nsatır"');
    expect(csvText('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    for (const v of ['=1+1', '+90', '-5', '@kullanici']) expect(csvText(v)).toBe(`'${v}`);
    expect(csvText('Ödev')).toBe('Ödev');
    expect(csvNumber(81.25)).toBe('81,25');
    expect(csvNumber(null)).toBe('');
  });

  test('ödev başlığındaki enjeksiyon karakteri çizelgede etkisizleştirilir', async () => {
    await addAssignment({ title: '=CMD()' });
    const res = await csv(hoca);
    expect(res.body.slice(1).split('\r\n')[0]).toBe("Ad Soyad;E-posta;'=CMD();Ortalama");
  });

  test('öğrenci 403, başka dersin eğitmeni 403, olmayan ders 404 (JSON hata)', async () => {
    const forbidden = await request(app).get(`/api/courses/${courseId}/gradebook.csv`).set(as(ali));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
    expect((await request(app).get(`/api/courses/${courseId}/gradebook.csv`).set(as(hoca2))).status).toBe(403);
    const missing = await request(app).get('/api/courses/999999999/gradebook.csv').set(as(hoca));
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
    expect((await request(app).get(`/api/courses/${courseId}/gradebook.csv`)).status).toBe(401);
  });
});
