// checkDeadline ve createSubmission servisleri (#17). Gerçek veritabanı gerekir.
// Saat `now` parametresiyle sabitlenir; her test kendi kurs, ödev ve öğrencisini oluşturur,
// seed verisine dokunmaz. Sonunda bu dosyanın oluşturduğu kayıtlar silinir.
const { pool } = require('../src/db');
const { checkDeadline } = require('../src/services/deadline');
const { createSubmission } = require('../src/services/submissions');

const DOMAIN = '@deadline-test.example';
const DUE = new Date('2026-11-02T20:59:00.000Z');
const at = (ms) => new Date(DUE.getTime() + ms);
let seq = 0;

async function cleanup() {
  await pool.query(
    `DELETE FROM submissions WHERE student_id IN (SELECT id FROM users WHERE email LIKE $1)`,
    [`%${DOMAIN}`],
  );
  await pool.query(
    `DELETE FROM courses WHERE instructor_id IN (SELECT id FROM users WHERE email LIKE $1)`,
    [`%${DOMAIN}`],
  );
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%${DOMAIN}`]);
}

async function setup(assignment = {}) {
  seq += 1;
  const a = {
    isPublished: true, latePolicy: 'closed', lateWindowHours: 0, ...assignment,
  };
  const mk = async (role) => (await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, 'hash', $3) RETURNING id`,
    [`${role}${seq}${DOMAIN}`, `Test ${role}`, role],
  )).rows[0].id;
  const instructorId = await mk('instructor');
  const studentId = await mk('student');
  const { rows: [course] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ($1, 'Test', '2026-Güz', $2, $3) RETURNING id`,
    [`DT${seq}`, instructorId, `DT${String(seq).padStart(6, '0')}`],
  );
  const { rows: [asg] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, late_policy, late_window_hours,
                              late_penalty_percent, is_published)
     VALUES ($1, 'Test ödevi', $2, $3, $4, $5, $6) RETURNING id`,
    [course.id, DUE, a.latePolicy, a.lateWindowHours, a.latePolicy === 'penalty' ? 10 : 0, a.isPublished],
  );
  return { studentId, assignmentId: asg.id };
}

beforeAll(cleanup);
afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('checkDeadline', () => {
  test('teslime 1 sn kala kabul eder', async () => {
    const { assignmentId, studentId } = await setup();
    const r = await checkDeadline(pool, assignmentId, studentId, at(-1000));
    expect(r).toEqual({ allowed: true, isLate: false, dueAt: DUE });
  });

  test('tam bitiş anında kabul eder', async () => {
    const { assignmentId, studentId } = await setup();
    const r = await checkDeadline(pool, assignmentId, studentId, DUE);
    expect(r.allowed).toBe(true);
  });

  test('1 sn sonra 403 DEADLINE_PASSED', async () => {
    const { assignmentId, studentId } = await setup();
    await expect(checkDeadline(pool, assignmentId, studentId, at(1000)))
      .rejects.toMatchObject({ status: 403, code: 'DEADLINE_PASSED' });
  });

  test('ek süreli öğrenci süre dolduktan sonra kabul edilir, dueAt ek süredir', async () => {
    const { assignmentId, studentId } = await setup();
    const extended = at(2 * 24 * 3600 * 1000);
    await pool.query(
      'INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1, $2, $3)',
      [assignmentId, studentId, extended],
    );
    const r = await checkDeadline(pool, assignmentId, studentId, at(3600 * 1000));
    expect(r).toEqual({ allowed: true, isLate: false, dueAt: extended });
    await expect(checkDeadline(pool, assignmentId, studentId, at(3 * 24 * 3600 * 1000)))
      .rejects.toMatchObject({ status: 403, code: 'DEADLINE_PASSED' });
  });

  test('ek süre yalnızca o öğrenci için geçerlidir', async () => {
    const a = await setup();
    const b = await setup();
    await pool.query(
      'INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1, $2, $3)',
      [a.assignmentId, b.studentId, at(24 * 3600 * 1000)],
    );
    await expect(checkDeadline(pool, a.assignmentId, a.studentId, at(1000)))
      .rejects.toMatchObject({ code: 'DEADLINE_PASSED' });
  });

  test('penalty politikasında pencere içinde isLate=true', async () => {
    const { assignmentId, studentId } = await setup({ latePolicy: 'penalty', lateWindowHours: 24 });
    const r = await checkDeadline(pool, assignmentId, studentId, at(3600 * 1000));
    expect(r).toEqual({ allowed: true, isLate: true, dueAt: DUE });
    const edge = await checkDeadline(pool, assignmentId, studentId, at(24 * 3600 * 1000));
    expect(edge.isLate).toBe(true);
  });

  test('penalty penceresi bittikten sonra 403', async () => {
    const { assignmentId, studentId } = await setup({ latePolicy: 'penalty', lateWindowHours: 24 });
    await expect(checkDeadline(pool, assignmentId, studentId, at(24 * 3600 * 1000 + 1000)))
      .rejects.toMatchObject({ status: 403, code: 'DEADLINE_PASSED' });
  });

  test('taslak ödev 404 NOT_FOUND', async () => {
    const { assignmentId, studentId } = await setup({ isPublished: false });
    await expect(checkDeadline(pool, assignmentId, studentId, at(-1000)))
      .rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  test('olmayan ödev 404 NOT_FOUND', async () => {
    const { studentId } = await setup();
    await expect(checkDeadline(pool, 2147483647, studentId, at(-1000)))
      .rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});

describe('createSubmission', () => {
  async function inTx(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  test('ardışık çağrılarda sürüm 1 ve 2 olur', async () => {
    const { assignmentId, studentId } = await setup();
    const first = await inTx((tx) => createSubmission(tx, { assignmentId, studentId, isLate: false }));
    const second = await inTx((tx) => createSubmission(tx, { assignmentId, studentId, isLate: true }));
    expect(first).toMatchObject({ version: 1, isLate: false });
    expect(second).toMatchObject({ version: 2, isLate: true });
    expect(typeof first.id).toBe('number');
    expect(first.submittedAt).toBeInstanceOf(Date);
  });

  test('eşzamanlı iki transaction çakışmadan 1 ve 2 alır', async () => {
    const { assignmentId, studentId } = await setup();
    const results = await Promise.all([
      inTx((tx) => createSubmission(tx, { assignmentId, studentId, isLate: false })),
      inTx((tx) => createSubmission(tx, { assignmentId, studentId, isLate: false })),
    ]);
    expect(results.map((r) => r.version).sort()).toEqual([1, 2]);
  });

  test('farklı öğrencilerin sürümleri birbirinden bağımsızdır', async () => {
    const a = await setup();
    const b = await setup();
    const ra = await inTx((tx) => createSubmission(tx, { ...a, isLate: false }));
    const rb = await inTx((tx) => createSubmission(tx, { ...b, isLate: false }));
    expect(ra.version).toBe(1);
    expect(rb.version).toBe(1);
  });
});
