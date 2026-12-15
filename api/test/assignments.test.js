// Ödev uçları (#16): CRUD, yayınlama ve ek süre. Gerçek veritabanı gerekir.
// Her test kendi dersini/kullanıcılarını oluşturur; seed verisine dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');

const DOMAIN = '@assignments-test.local';
const DAY = 24 * 3600 * 1000;
const future = (days = 7) => new Date(Date.now() + days * DAY).toISOString();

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

async function createCourse(instructor, code) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ($1, 'Test dersi', '2026 Güz', $2, $3) RETURNING id`,
    [code, instructor.id, `${code}XXXX`.slice(0, 8)],
  );
  return row.id;
}

const enroll = (course, student) => pool.query(
  'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)',
  [course, student.id],
);

const as = (u) => ({ Authorization: `Bearer ${u.token}` });
const body = (over = {}) => ({ title: 'Ödev 1', dueAt: future(), ...over });

let hoca; let hoca2; let ali; let veli; let dis; let courseId;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  dis = await createUser('dis', 'student'); // derse kayıtsız
  courseId = await createCourse(hoca, 'AT101');
  await enroll(courseId, ali);
  await enroll(courseId, veli);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

async function makeAssignment(over = {}, publish = false) {
  const res = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca)).send(body(over));
  expect(res.status).toBe(201);
  if (publish) {
    const p = await request(app).post(`/api/assignments/${res.body.assignment.id}/publish`).set(as(hoca));
    expect(p.status).toBe(200);
  }
  return res.body.assignment;
}

describe('POST /api/courses/:id/assignments', () => {
  test('taslak ödev oluşturur ve varsayılanları uygular', async () => {
    const res = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca))
      .send(body({ title: '  Ödev 1  ' }));
    expect(res.status).toBe(201);
    expect(res.body.assignment).toMatchObject({
      courseId,
      title: 'Ödev 1',
      description: '',
      weight: 20,
      maxPoints: 100,
      allowedExtensions: ['pdf'],
      maxFileSizeBytes: 10485760,
      latePolicy: 'closed',
      lateWindowHours: 0,
      latePenaltyPercent: 0,
      missingCountsAsZero: true,
      isPublished: false,
      publishedAt: null,
    });
    expect(res.body.assignment.dueAt).toMatch(/Z$/);
  });

  test('öğrenci 403 alır', async () => {
    const res = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(ali)).send(body());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  test('başka dersin eğitmeni 403, olmayan ders 404 alır', async () => {
    const other = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca2)).send(body());
    expect(other.status).toBe(403);
    const missing = await request(app).post('/api/courses/999999999/assignments').set(as(hoca)).send(body());
    expect(missing.status).toBe(404);
  });

  test('token yoksa 401 döner', async () => {
    const res = await request(app).post(`/api/courses/${courseId}/assignments`).send(body());
    expect(res.status).toBe(401);
  });

  test.each([
    ['boş başlık', { title: '   ' }, 'title'],
    ['201 karakterlik başlık', { title: 'a'.repeat(201) }, 'title'],
    ['geçmiş teslim tarihi', { dueAt: '2020-01-01T00:00:00.000Z' }, 'dueAt'],
    ['geçersiz tarih', { dueAt: 'yarın' }, 'dueAt'],
    ['ağırlık 0', { weight: 0 }, 'weight'],
    ['azami puan negatif', { maxPoints: -5 }, 'maxPoints'],
    ['boş uzantı listesi', { allowedExtensions: [] }, 'allowedExtensions'],
    ['büyük harfli uzantı', { allowedExtensions: ['PDF'] }, 'allowedExtensions.0'],
    ['noktalı uzantı', { allowedExtensions: ['.pdf'] }, 'allowedExtensions.0'],
    ['50 MB üstü boyut', { maxFileSizeBytes: 52428801 }, 'maxFileSizeBytes'],
    ['sıfır boyut', { maxFileSizeBytes: 0 }, 'maxFileSizeBytes'],
    ['bilinmeyen politika', { latePolicy: 'serbest' }, 'latePolicy'],
    ['penalty ama pencere 0', { latePolicy: 'penalty', lateWindowHours: 0 }, 'lateWindowHours'],
    ['closed ama pencere > 0', { lateWindowHours: 5 }, 'lateWindowHours'],
    ['closed ama ceza > 0', { latePenaltyPercent: 10 }, 'latePenaltyPercent'],
    ['ceza 101', { latePolicy: 'penalty', lateWindowHours: 1, latePenaltyPercent: 101 }, 'latePenaltyPercent'],
  ])('%s → 400 VALIDATION_ERROR', async (_, over, path) => {
    const res = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca)).send(body(over));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.path)).toContain(path);
  });

  test('penalty politikası geçerli bileşimle kabul edilir', async () => {
    const a = await makeAssignment({ latePolicy: 'penalty', lateWindowHours: 24, latePenaltyPercent: 10 });
    expect(a).toMatchObject({ latePolicy: 'penalty', lateWindowHours: 24, latePenaltyPercent: 10 });
  });
});

describe('GET /api/courses/:id/assignments', () => {
  test('eğitmen taslaklar dahil hepsini dueAt artan sırada görür', async () => {
    const later = await makeAssignment({ title: 'Geç', dueAt: future(10) });
    const sooner = await makeAssignment({ title: 'Erken', dueAt: future(3) }, true);
    const res = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.items.map((a) => a.id)).toEqual([sooner.id, later.id]);
    expect(res.body.items[0].myStatus).toBeUndefined();
  });

  test('öğrenci yalnızca yayındakileri effectiveDueAt ve myStatus ile görür', async () => {
    await makeAssignment({ title: 'Taslak' });
    const pub = await makeAssignment({ title: 'Yayında' }, true);
    const res = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(ali));
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      id: pub.id, effectiveDueAt: pub.dueAt, myStatus: 'missing',
    });
  });

  test('myStatus son sürüme göre submitted / late olur, ek süre effectiveDueAt\'e yansır', async () => {
    const pub = await makeAssignment({}, true);
    await pool.query('INSERT INTO submissions (assignment_id, student_id, version, is_late) VALUES ($1,$2,1,TRUE)', [pub.id, ali.id]);
    await pool.query('INSERT INTO submissions (assignment_id, student_id, version, is_late) VALUES ($1,$2,2,FALSE)', [pub.id, ali.id]);
    await pool.query('INSERT INTO submissions (assignment_id, student_id, version, is_late) VALUES ($1,$2,1,TRUE)', [pub.id, veli.id]);
    const ext = future(14);
    await pool.query('INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1,$2,$3)', [pub.id, veli.id, ext]);

    const a = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(ali));
    expect(a.body.items[0].myStatus).toBe('submitted');
    const v = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(veli));
    expect(v.body.items[0]).toMatchObject({ myStatus: 'late', effectiveDueAt: ext });
  });

  test('kayıtsız öğrenci ve başka dersin eğitmeni 403, olmayan ders 404', async () => {
    expect((await request(app).get(`/api/courses/${courseId}/assignments`).set(as(dis))).status).toBe(403);
    expect((await request(app).get(`/api/courses/${courseId}/assignments`).set(as(hoca2))).status).toBe(403);
    expect((await request(app).get('/api/courses/999999999/assignments').set(as(ali))).status).toBe(404);
  });

  test('geçersiz id 400 döner', async () => {
    const res = await request(app).get('/api/courses/abc/assignments').set(as(hoca));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('GET /api/assignments/:id', () => {
  test('eğitmen taslağı görür', async () => {
    const a = await makeAssignment();
    const res = await request(app).get(`/api/assignments/${a.id}`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.assignment).toMatchObject({ id: a.id, isPublished: false });
  });

  test('öğrenci yayındaki ödevi effectiveDueAt, myStatus ve files ile görür', async () => {
    const a = await makeAssignment({}, true);
    await pool.query(
      `INSERT INTO assignment_files (assignment_id, uploaded_by, stored_name, original_name, ext, size_bytes, checksum_sha256)
       VALUES ($1, $2, gen_random_uuid(), 'yonerge.pdf', 'pdf', 1234, $3)`,
      [a.id, hoca.id, 'a'.repeat(64)],
    );
    const res = await request(app).get(`/api/assignments/${a.id}`).set(as(ali));
    expect(res.status).toBe(200);
    expect(res.body.assignment).toMatchObject({
      id: a.id,
      myStatus: 'missing',
      effectiveDueAt: a.dueAt,
      files: [{ id: expect.any(Number), originalName: 'yonerge.pdf', sizeBytes: 1234 }],
    });
  });

  test('öğrenci taslak ödevde 404 alır', async () => {
    const a = await makeAssignment();
    const res = await request(app).get(`/api/assignments/${a.id}`).set(as(ali));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  test('kayıtsız öğrenci ve başka dersin eğitmeni 403, olmayan ödev 404', async () => {
    const a = await makeAssignment({}, true);
    expect((await request(app).get(`/api/assignments/${a.id}`).set(as(dis))).status).toBe(403);
    expect((await request(app).get(`/api/assignments/${a.id}`).set(as(hoca2))).status).toBe(403);
    expect((await request(app).get('/api/assignments/999999999').set(as(hoca))).status).toBe(404);
  });

  test('geçersiz id 400 döner', async () => {
    expect((await request(app).get('/api/assignments/abc').set(as(hoca))).status).toBe(400);
  });
});

describe('PATCH /api/assignments/:id', () => {
  test('yalnızca gönderilen alanları değiştirir', async () => {
    const a = await makeAssignment({ weight: 30 });
    const res = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca))
      .send({ title: 'Yeni başlık', maxPoints: 50 });
    expect(res.status).toBe(200);
    expect(res.body.assignment).toMatchObject({ title: 'Yeni başlık', maxPoints: 50, weight: 30, dueAt: a.dueAt });
  });

  test('politika birleşik değerlerle denetlenir', async () => {
    const a = await makeAssignment({ latePolicy: 'penalty', lateWindowHours: 24, latePenaltyPercent: 10 });
    // Yalnızca politikayı closed yapmak, mevcut pencere/ceza ile çelişir
    const bad = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca)).send({ latePolicy: 'closed' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d) => d.path)).toEqual(
      expect.arrayContaining(['lateWindowHours', 'latePenaltyPercent']),
    );
    const ok = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca))
      .send({ latePolicy: 'closed', lateWindowHours: 0, latePenaltyPercent: 0 });
    expect(ok.status).toBe(200);
    expect(ok.body.assignment.latePolicy).toBe('closed');
  });

  test('geçmiş teslim tarihi ve geçersiz alan 400 verir', async () => {
    const a = await makeAssignment();
    const past = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca)).send({ dueAt: '2020-01-01T00:00:00.000Z' });
    expect(past.status).toBe(400);
    const bad = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca)).send({ weight: -1 });
    expect(bad.status).toBe(400);
  });

  test('öğrenci ve başka dersin eğitmeni 403, olmayan ödev 404', async () => {
    const a = await makeAssignment({}, true);
    expect((await request(app).patch(`/api/assignments/${a.id}`).set(as(ali)).send({ title: 'x' })).status).toBe(403);
    expect((await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca2)).send({ title: 'x' })).status).toBe(403);
    expect((await request(app).patch('/api/assignments/999999999').set(as(hoca)).send({ title: 'x' })).status).toBe(404);
  });
});

describe('DELETE /api/assignments/:id', () => {
  test('teslimsiz ödevi siler (204)', async () => {
    const a = await makeAssignment();
    const res = await request(app).delete(`/api/assignments/${a.id}`).set(as(hoca));
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect((await request(app).get(`/api/assignments/${a.id}`).set(as(hoca))).status).toBe(404);
  });

  test('teslimli ödev 409 HAS_SUBMISSIONS verir ve silinmez', async () => {
    const a = await makeAssignment({}, true);
    await pool.query('INSERT INTO submissions (assignment_id, student_id) VALUES ($1, $2)', [a.id, ali.id]);
    const res = await request(app).delete(`/api/assignments/${a.id}`).set(as(hoca));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('HAS_SUBMISSIONS');
    expect((await request(app).get(`/api/assignments/${a.id}`).set(as(hoca))).status).toBe(200);
  });

  test('öğrenci ve başka dersin eğitmeni 403, olmayan ödev 404', async () => {
    const a = await makeAssignment({}, true);
    expect((await request(app).delete(`/api/assignments/${a.id}`).set(as(ali))).status).toBe(403);
    expect((await request(app).delete(`/api/assignments/${a.id}`).set(as(hoca2))).status).toBe(403);
    expect((await request(app).delete('/api/assignments/999999999').set(as(hoca))).status).toBe(404);
  });
});

describe('POST /api/assignments/:id/publish', () => {
  test('yayınlar ve kayıtlı öğrencilere bildirim oluşturur', async () => {
    const a = await makeAssignment({ title: 'Bildirimli ödev' });
    const res = await request(app).post(`/api/assignments/${a.id}/publish`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.assignment.isPublished).toBe(true);
    expect(res.body.assignment.publishedAt).toMatch(/Z$/);

    const { rows } = await pool.query(
      `SELECT user_id, title FROM notifications WHERE kind = 'assignment_published' AND related_id = $1 ORDER BY user_id`,
      [a.id],
    );
    expect(rows.map((r) => r.user_id)).toEqual([ali.id, veli.id].sort((x, y) => x - y));
    expect(rows[0].title).toBe('Yeni ödev: Bildirimli ödev');
  });

  test('yayından sonra öğrenci ödevi görür', async () => {
    const a = await makeAssignment();
    expect((await request(app).get(`/api/assignments/${a.id}`).set(as(ali))).status).toBe(404);
    await request(app).post(`/api/assignments/${a.id}/publish`).set(as(hoca));
    expect((await request(app).get(`/api/assignments/${a.id}`).set(as(ali))).status).toBe(200);
  });

  test('ikinci yayınlama 409 ALREADY_PUBLISHED verir', async () => {
    const a = await makeAssignment({}, true);
    const res = await request(app).post(`/api/assignments/${a.id}/publish`).set(as(hoca));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_PUBLISHED');
  });

  test('teslim tarihi geçmişse 400 VALIDATION_ERROR verir', async () => {
    const a = await makeAssignment();
    await pool.query("UPDATE assignments SET due_at = now() - interval '1 hour' WHERE id = $1", [a.id]);
    const res = await request(app).post(`/api/assignments/${a.id}/publish`).set(as(hoca));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const { rows: [row] } = await pool.query('SELECT is_published FROM assignments WHERE id = $1', [a.id]);
    expect(row.is_published).toBe(false);
  });

  test('öğrenci ve başka dersin eğitmeni 403, olmayan ödev 404', async () => {
    const a = await makeAssignment();
    expect((await request(app).post(`/api/assignments/${a.id}/publish`).set(as(ali))).status).toBe(403);
    expect((await request(app).post(`/api/assignments/${a.id}/publish`).set(as(hoca2))).status).toBe(403);
    expect((await request(app).post('/api/assignments/999999999/publish').set(as(hoca))).status).toBe(404);
  });
});

describe('POST /api/assignments/:id/extensions', () => {
  test('yeni ek süre 201, aynı öğrenciye tekrar 200 ile güncellenir', async () => {
    const a = await makeAssignment({}, true);
    const first = future(14);
    const created = await request(app).post(`/api/assignments/${a.id}/extensions`).set(as(hoca))
      .send({ studentId: ali.id, newDueAt: first });
    expect(created.status).toBe(201);
    expect(created.body.extension).toMatchObject({
      id: expect.any(Number), assignmentId: a.id, studentId: ali.id, newDueAt: first,
    });
    expect(created.body.extension.createdAt).toMatch(/Z$/);

    const second = future(20);
    const updated = await request(app).post(`/api/assignments/${a.id}/extensions`).set(as(hoca))
      .send({ studentId: ali.id, newDueAt: second });
    expect(updated.status).toBe(200);
    expect(updated.body.extension).toMatchObject({ id: created.body.extension.id, newDueAt: second });

    const view = await request(app).get(`/api/assignments/${a.id}`).set(as(ali));
    expect(view.body.assignment.effectiveDueAt).toBe(second);
  });

  test('newDueAt ödevin tarihinden önceyse veya geçmişteyse 400 verir', async () => {
    const a = await makeAssignment({ dueAt: future(10) }, true);
    const before = await request(app).post(`/api/assignments/${a.id}/extensions`).set(as(hoca))
      .send({ studentId: ali.id, newDueAt: future(5) });
    expect(before.status).toBe(400);
    expect(before.body.error.details[0].path).toBe('newDueAt');

    await pool.query("UPDATE assignments SET due_at = now() - interval '2 days' WHERE id = $1", [a.id]);
    const past = await request(app).post(`/api/assignments/${a.id}/extensions`).set(as(hoca))
      .send({ studentId: ali.id, newDueAt: new Date(Date.now() - DAY).toISOString() });
    expect(past.status).toBe(400);
    expect(past.body.error.details[0].path).toBe('newDueAt');
  });

  test('derse kayıtlı olmayan öğrenci 400 (path studentId) verir', async () => {
    const a = await makeAssignment({}, true);
    const res = await request(app).post(`/api/assignments/${a.id}/extensions`).set(as(hoca))
      .send({ studentId: dis.id, newDueAt: future(14) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('studentId');
  });

  test('eksik gövde 400 verir', async () => {
    const a = await makeAssignment({}, true);
    const res = await request(app).post(`/api/assignments/${a.id}/extensions`).set(as(hoca)).send({});
    expect(res.status).toBe(400);
  });

  test('öğrenci ve başka dersin eğitmeni 403, olmayan ödev 404', async () => {
    const a = await makeAssignment({}, true);
    const payload = { studentId: ali.id, newDueAt: future(14) };
    expect((await request(app).post(`/api/assignments/${a.id}/extensions`).set(as(ali)).send(payload)).status).toBe(403);
    expect((await request(app).post(`/api/assignments/${a.id}/extensions`).set(as(hoca2)).send(payload)).status).toBe(403);
    expect((await request(app).post('/api/assignments/999999999/extensions').set(as(hoca)).send(payload)).status).toBe(404);
  });
});
