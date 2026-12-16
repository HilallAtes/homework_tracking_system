// Teslim listeleri (#21): GET /api/assignments/:id/submissions ve /my-submissions.
// Gerçek veritabanı gerekir; her test kendi dersini/kullanıcılarını oluşturur.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');

const DOMAIN = '@sublist-test.local';
const DAY = 24 * 3600 * 1000;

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

async function addSubmission(assignmentId, student, version, isLate) {
  const { rows: [s] } = await pool.query(
    `INSERT INTO submissions (assignment_id, student_id, version, is_late)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [assignmentId, student.id, version, isLate],
  );
  await pool.query(
    `INSERT INTO submission_files (submission_id, stored_name, original_name, ext, size_bytes, checksum_sha256)
     VALUES ($1, gen_random_uuid(), $2, 'pdf', 1234, $3)`,
    [s.id, `odev-v${version}.pdf`, 'a'.repeat(64)],
  );
  return s.id;
}

let hoca; let hoca2; let ali; let veli; let dis; let assignmentId; let draftId;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  dis = await createUser('dis', 'student');
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('SL101', 'Liste dersi', '2026 Güz', $1, 'SL101XXX') RETURNING id`,
    [hoca.id],
  );
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)', [c.id, ali.id, veli.id]);
  const due = new Date(Date.now() + 7 * DAY);
  ({ rows: [{ id: assignmentId }] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, is_published, published_at)
     VALUES ($1, 'Ödev 1', $2, TRUE, now()) RETURNING id`,
    [c.id, due],
  ));
  ({ rows: [{ id: draftId }] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at) VALUES ($1, 'Taslak', $2) RETURNING id`,
    [c.id, due],
  ));
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('GET /api/assignments/:id/submissions', () => {
  test('her öğrenci için bir satır: son sürüm, not ve ek süre', async () => {
    await addSubmission(assignmentId, ali, 1, false);
    const latest = await addSubmission(assignmentId, ali, 2, true);
    await pool.query(
      'INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by) VALUES ($1, 80, 8, $2)',
      [latest, hoca.id],
    );
    const ext = new Date(Date.now() + 9 * DAY);
    await pool.query(
      'INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1, $2, $3)',
      [assignmentId, veli.id, ext],
    );

    const res = await request(app).get(`/api/assignments/${assignmentId}/submissions`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    const [a, v] = res.body.items; // ada göre sıralı: ali, veli
    expect(a.student).toEqual({ id: ali.id, fullName: 'ali', email: `ali${DOMAIN}` });
    expect(a.status).toBe('late');
    expect(a.latestSubmission).toMatchObject({ id: latest, version: 2, isLate: true });
    expect(a.latestSubmission.file).toMatchObject({ originalName: 'odev-v2.pdf', sizeBytes: 1234 });
    expect(a.grade).toMatchObject({ points: 80, latePenaltyApplied: 8, finalPoints: 72 });
    expect(a.grade.gradedBy).toEqual({ id: hoca.id, fullName: 'hoca' });
    expect(v.status).toBe('missing');
    expect(v.latestSubmission).toBeNull();
    expect(v.grade).toBeNull();
    expect(v.extension).toEqual({ newDueAt: ext.toISOString() });
  });

  test('filter=ungraded yalnızca teslim edip notlanmamışları döner', async () => {
    await addSubmission(assignmentId, veli, 1, false);
    const res = await request(app)
      .get(`/api/assignments/${assignmentId}/submissions?filter=ungraded`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.student.id)).toEqual([veli.id]);
  });

  test('geçersiz filter 400 VALIDATION_ERROR', async () => {
    const res = await request(app)
      .get(`/api/assignments/${assignmentId}/submissions?filter=hepsi`).set(as(hoca));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('başka eğitmen 403, öğrenci 403', async () => {
    const r1 = await request(app).get(`/api/assignments/${assignmentId}/submissions`).set(as(hoca2));
    expect(r1.status).toBe(403);
    const r2 = await request(app).get(`/api/assignments/${assignmentId}/submissions`).set(as(ali));
    expect(r2.status).toBe(403);
  });

  test('olmayan ödev 404', async () => {
    const res = await request(app).get('/api/assignments/99999999/submissions').set(as(hoca));
    expect(res.status).toBe(404);
  });
});

describe('GET /api/assignments/:id/my-submissions', () => {
  test('öğrencinin tüm sürümleri en yeni önce, not yalnızca notlanmış sürümde', async () => {
    const first = await addSubmission(assignmentId, ali, 1, false);
    await pool.query(
      'INSERT INTO grades (submission_id, points, graded_by) VALUES ($1, 90, $2)',
      [first, hoca.id],
    );
    await addSubmission(assignmentId, ali, 2, false);
    await addSubmission(assignmentId, veli, 1, false);

    const res = await request(app).get(`/api/assignments/${assignmentId}/my-submissions`).set(as(ali));
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.version)).toEqual([2, 1]);
    expect(res.body.items[0].grade).toBeNull();
    expect(res.body.items[1].grade).toMatchObject({ points: 90, finalPoints: 90 });
    expect(res.body.items[1].file.originalName).toBe('odev-v1.pdf');
  });

  test('derse kayıtsız öğrenci 403, eğitmen 403', async () => {
    const r1 = await request(app).get(`/api/assignments/${assignmentId}/my-submissions`).set(as(dis));
    expect(r1.status).toBe(403);
    const r2 = await request(app).get(`/api/assignments/${assignmentId}/my-submissions`).set(as(hoca));
    expect(r2.status).toBe(403);
  });

  test('taslak ödev öğrenciye 404', async () => {
    const res = await request(app).get(`/api/assignments/${draftId}/my-submissions`).set(as(ali));
    expect(res.status).toBe(404);
  });
});
