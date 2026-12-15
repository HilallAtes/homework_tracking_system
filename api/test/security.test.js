// Uçlar arası güvenlik testleri (#29): başkasının kaynağına erişim ve şifre alanlarının sızmaması.
// Veri doğrudan SQL ile kurulur; her test kendi verisini oluşturur, seed'e dokunulmaz.
const request = require('supertest');
const bcrypt = require('bcrypt');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');

const DOMAIN = '@security-test.local';
const PASSWORD = 'sifre12345';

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
  const hash = await bcrypt.hash(PASSWORD, 4);
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, $3, $4) RETURNING id, email, full_name, role, is_active, created_at`,
    [`${name}${DOMAIN}`, name, hash, role],
  );
  return { ...row, token: signToken(row).token };
}

const as = (u) => ({ Authorization: `Bearer ${u.token}` });

let admin; let hoca; let ali; let veli; let courseId; let assignmentId; let aliSubmissionId; let aliGradeId;

beforeAll(async () => {
  await cleanup();
  admin = await createUser('admin', 'admin');
  hoca = await createUser('hoca', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  ({ rows: [{ id: courseId }] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('SC101', 'Güvenlik dersi', '2026 Güz', $1, 'SC101XXX') RETURNING id`,
    [hoca.id],
  ));
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)', [courseId, ali.id, veli.id]);
  ({ rows: [{ id: assignmentId }] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, is_published)
     VALUES ($1, 'Ödev', now() + interval '7 days', TRUE) RETURNING id`,
    [courseId],
  ));
  ({ rows: [{ id: aliSubmissionId }] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id) VALUES ($1, $2) RETURNING id',
    [assignmentId, ali.id],
  ));
  ({ rows: [{ id: aliGradeId }] } = await pool.query(
    'INSERT INTO grades (submission_id, points, graded_by) VALUES ($1, 70, $2) RETURNING id',
    [aliSubmissionId, hoca.id],
  ));
  await pool.query(
    `INSERT INTO feedback (grade_id, author_id, body) VALUES ($1, $2, 'Güzel iş')`,
    [aliGradeId, hoca.id],
  );
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('Başka öğrencinin kaynağı', () => {
  test("öğrenci B, öğrenci A'nın submission_id'siyle not giremez → 403", async () => {
    const res = await request(app).put(`/api/submissions/${aliSubmissionId}/grade`).set(as(veli)).send({ points: 100 });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    const { rows: [g] } = await pool.query('SELECT points FROM grades WHERE id = $1', [aliGradeId]);
    expect(Number(g.points)).toBe(70);
  });

  test("öğrenci B, öğrenci A'nın notunun geri bildirimini okuyamaz ve yazamaz → 403", async () => {
    const read = await request(app).get(`/api/grades/${aliGradeId}/feedback`).set(as(veli));
    expect(read.status).toBe(403);
    const write = await request(app).post(`/api/grades/${aliGradeId}/feedback`).set(as(veli)).send({ body: 'x' });
    expect(write.status).toBe(403);
    const { rowCount } = await pool.query('SELECT 1 FROM feedback WHERE grade_id = $1', [aliGradeId]);
    expect(rowCount).toBe(1);
  });

  test("öğrenci kendi ortalamasını görür; başka öğrencinin id'si ile istek yolu yoktur", async () => {
    // my-average yolunda öğrenci kimliği yok: yanıt her zaman oturumdaki öğrenciye aittir
    const a = await request(app).get(`/api/courses/${courseId}/my-average`).set(as(ali));
    const v = await request(app).get(`/api/courses/${courseId}/my-average`).set(as(veli));
    expect(a.body.items[0].grade).toMatchObject({ points: 70 });
    expect(v.body.items[0].grade).toBeNull();
  });

  test('öğrenci taslak ödev ve eğitmen uçlarına erişemez', async () => {
    for (const [method, url] of [
      ['get', `/api/courses/${courseId}/stats`],
      ['get', `/api/courses/${courseId}/gradebook.csv`],
      ['post', `/api/assignments/${assignmentId}/publish`],
      ['delete', `/api/assignments/${assignmentId}`],
    ]) {
      const res = await request(app)[method](url).set(as(veli));
      expect(res.status).toBe(403);
    }
  });
});

describe('Şifre alanları hiçbir yanıtta yer almaz', () => {
  // Anahtar olarak ("password": ...) ya da bcrypt hash'i. Doğrulama hatalarındaki
  // `path: "password"` yalnızca alan adıdır, değer sızıntısı değildir.
  const LEAK = /"(password|passwordHash|password_hash)"\s*:|\$2[aby]\$/i;

  test('kimlik, kullanıcı, ders, ödev, not ve rapor yanıtları', async () => {
    const responses = [
      await request(app).post('/api/auth/login').send({ email: ali.email, password: PASSWORD }),
      await request(app).post('/api/auth/register').send({
        email: `yeni${DOMAIN}`, password: PASSWORD, fullName: 'Yeni Kullanıcı',
      }),
      await request(app).get('/api/auth/me').set(as(ali)),
      await request(app).get('/api/admin/users').set(as(admin)),
      await request(app).get('/api/courses').set(as(hoca)),
      await request(app).get(`/api/courses/${courseId}`).set(as(hoca)),
      await request(app).get(`/api/courses/${courseId}/students`).set(as(hoca)),
      await request(app).get(`/api/courses/${courseId}/assignments`).set(as(ali)),
      await request(app).get(`/api/assignments/${assignmentId}`).set(as(hoca)),
      await request(app).get(`/api/courses/${courseId}/my-average`).set(as(ali)),
      await request(app).get(`/api/courses/${courseId}/stats`).set(as(hoca)),
      await request(app).get(`/api/courses/${courseId}/gradebook.csv`).set(as(hoca)),
      await request(app).put(`/api/submissions/${aliSubmissionId}/grade`).set(as(hoca)).send({ points: 75 }),
      await request(app).get(`/api/grades/${aliGradeId}/feedback`).set(as(ali)),
      await request(app).get('/api/notifications').set(as(ali)),
    ];
    for (const res of responses) {
      expect(res.status).toBeLessThan(300);
      expect(`${res.text}`).not.toMatch(LEAK);
    }
    // Giriş yanıtı yalnızca beklenen anahtarları içerir (token + kullanıcı)
    expect(Object.keys(responses[0].body.user).sort()).toEqual(
      ['createdAt', 'email', 'fullName', 'id', 'isActive', 'role'],
    );
  });

  test('hata yanıtları da şifre alanı içermez', async () => {
    const bad = await request(app).post('/api/auth/login').send({ email: ali.email, password: 'yanlis-sifre' });
    expect(bad.status).toBe(401);
    expect(bad.text).not.toMatch(LEAK);
    const invalid = await request(app).post('/api/auth/register').send({ email: 'x', password: '1' });
    expect(invalid.status).toBe(400);
    expect(invalid.text).not.toMatch(LEAK);
  });
});
