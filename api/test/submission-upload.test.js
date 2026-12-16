const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'submission-upload-test-'));
process.env.STORAGE_DIR = STORAGE;

const express = require('express');
const request = require('supertest');
const { pool } = require('../src/db');
const { errorHandler, signToken } = require('../src/middleware');
const { createSubmissionRouter } = require('../src/files/submissions');

const { checkDeadline } = require('../src/services/deadline');
const { createSubmission } = require('../src/services/submissions');

// Gerçek checkDeadline / createSubmission (#17) kullanılır; saat testten kontrol edilir ve
// her deadline çağrısının hangi bağlantıyla yapıldığı kaydedilir.
let clock;
let deadlineCalls;

async function trackedCheckDeadline(db, ...rest) {
  deadlineCalls.push(db === pool ? 'pool' : 'transaction');
  return checkDeadline(db, ...rest);
}

function buildApp(overrides = {}) {
  const app = express();
  app.use('/api/assignments', createSubmissionRouter({
    checkDeadline: trackedCheckDeadline,
    now: () => clock,
    ...overrides,
  }));
  app.use(errorHandler);
  return app;
}

const DOMAIN = '@submission-upload-test.local';
const KB = 1024;
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2 * KB, 0x20)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(KB, 0)]);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const pdfOfSize = (size) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(size - 9, 0x20)]);

async function cleanup() {
  const courses = "SELECT id FROM courses WHERE code = 'SUBTEST'";
  await pool.query(`DELETE FROM submissions WHERE assignment_id IN (SELECT id FROM assignments WHERE course_id IN (${courses}))`);
  await pool.query("DELETE FROM courses WHERE code = 'SUBTEST'");
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%${DOMAIN}`]);
}

async function createUser(name, role = 'student') {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, 'h', $3) RETURNING id, email, full_name, role, is_active, created_at`,
    [`${name}${DOMAIN}`, name, role],
  );
  return { ...row, token: signToken(row).token };
}

const ls = (dir) => (fs.existsSync(path.join(STORAGE, dir)) ? fs.readdirSync(path.join(STORAGE, dir)) : []);
const submissionRows = async () => (await pool.query(
  'SELECT s.*, f.stored_name FROM submissions s LEFT JOIN submission_files f ON f.submission_id = s.id WHERE s.assignment_id = $1 ORDER BY s.version',
  [assignment.id],
)).rows;

let app;
let instructor;
let ali;
let outsider;
let course;
let assignment;
const DUE = new Date('2026-11-02T20:59:00.000Z');

beforeEach(async () => {
  await cleanup();
  for (const dir of ['tmp', 'submissions', 'assignments']) {
    for (const f of ls(dir)) fs.rmSync(path.join(STORAGE, dir, f));
  }
  clock = new Date('2026-11-01T12:00:00.000Z');
  deadlineCalls = [];
  app = buildApp();
  instructor = await createUser('egitmen', 'instructor');
  ali = await createUser('ali');
  outsider = await createUser('kayitsiz');
  ({ rows: [course] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('SUBTEST', 'Ders', '2026 Güz', $1, 'SUBTEST1') RETURNING *`, [instructor.id]));
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)', [course.id, ali.id]);
  ({ rows: [assignment] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, is_published, allowed_extensions, max_file_size_bytes)
     VALUES ($1, 'Ödev 1', $2, true, '{pdf,docx}', $3) RETURNING *`, [course.id, DUE, 10 * KB]));
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  fs.rmSync(STORAGE, { recursive: true, force: true });
});

const upload = (user, buf = PDF, name = 'odev1.pdf', id = assignment.id, theApp = app) => request(theApp)
  .post(`/api/assignments/${id}/submissions`)
  .set('Authorization', `Bearer ${user.token}`)
  .attach('file', buf, name);

describe('geçerli teslim', () => {
  test('201: sürüm 1, dosya bilgileri; diskte UUID adıyla, satırlar veritabanında', async () => {
    const res = await upload(ali, PDF, 'Ödev 1 — Ali.pdf');
    expect(res.status).toBe(201);
    expect(res.body.submission).toEqual({
      id: expect.any(Number),
      assignmentId: assignment.id,
      version: 1,
      isLate: false,
      submittedAt: expect.stringMatching(/Z$/),
      file: { id: expect.any(Number), originalName: 'Ödev 1 — Ali.pdf', sizeBytes: PDF.length },
    });

    const [row] = await submissionRows();
    expect(ls('submissions')).toEqual([row.stored_name]);
    expect(ls('tmp')).toHaveLength(0);
    expect(sha256(fs.readFileSync(path.join(STORAGE, 'submissions', row.stored_name)))).toBe(sha256(PDF));
  });

  test('her yükleme yeni sürüm; eski sürüm ve dosyası silinmez', async () => {
    await upload(ali);
    const res = await upload(ali, PDF, 'odev1-duzeltilmis.pdf');
    expect(res.body.submission.version).toBe(2);
    expect(await submissionRows()).toHaveLength(2);
    expect(ls('submissions')).toHaveLength(2);
  });

  test('deadline iki kez kontrol edilir: dosyadan önce havuzla, kayıttan önce transaction içinde', async () => {
    await upload(ali);
    expect(deadlineCalls).toEqual(['pool', 'transaction']);
  });

  test('checkDeadline isLate: true dönerse teslim geç işaretlenir', async () => {
    const lateApp = buildApp({
      checkDeadline: async (...args) => ({ ...(await trackedCheckDeadline(...args)), isLate: true }),
    });
    const res = await upload(ali, PDF, 'odev1.pdf', assignment.id, lateApp);
    expect(res.status).toBe(201);
    expect(res.body.submission.isLate).toBe(true);
  });
});

describe('deadline kilidi', () => {
  test('süre geçmişse 403 DEADLINE_PASSED; dosya hiç okunmaz', async () => {
    clock = new Date(DUE.getTime() + 1000);
    const res = await upload(ali);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DEADLINE_PASSED');
    expect(deadlineCalls).toEqual(['pool']);
    expect(ls('tmp')).toHaveLength(0);
    expect(ls('submissions')).toHaveLength(0);
    expect(await submissionRows()).toHaveLength(0);
  });

  test('yükleme sürerken süre dolarsa 403 ve dosya diske bırakılmaz', async () => {
    // 1. kontrol geçer, dosya yazılır; 2. kontrolden önce saat deadline'ı geçer
    const racingApp = buildApp({
      checkDeadline: async (db, ...rest) => {
        const result = await trackedCheckDeadline(db, ...rest);
        if (db === pool) clock = new Date(DUE.getTime() + 1000);
        return result;
      },
      now: () => clock,
    });
    const res = await upload(ali, PDF, 'odev1.pdf', assignment.id, racingApp);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DEADLINE_PASSED');
    expect(ls('submissions')).toHaveLength(0);
    expect(ls('tmp')).toHaveLength(0);
    expect(await submissionRows()).toHaveLength(0);
  });
});

describe('deadline kilidi: ek süre ve cezalı politika (gerçek checkDeadline)', () => {
  test('süre geçmiş ama öğrenciye ek süre tanınmış → 201', async () => {
    clock = new Date(DUE.getTime() + 3600 * 1000);
    await pool.query(
      'INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1, $2, $3)',
      [assignment.id, ali.id, new Date(DUE.getTime() + 2 * 3600 * 1000)]);
    const res = await upload(ali);
    expect(res.status).toBe(201);
    expect(res.body.submission.isLate).toBe(false);
  });

  test('cezalı politikada pencere içinde → 201 ve isLate: true', async () => {
    await pool.query(
      "UPDATE assignments SET late_policy = 'penalty', late_window_hours = 24, late_penalty_percent = 10 WHERE id = $1",
      [assignment.id]);
    clock = new Date(DUE.getTime() + 3600 * 1000);
    const res = await upload(ali);
    expect(res.status).toBe(201);
    expect(res.body.submission.isLate).toBe(true);
    const [row] = await submissionRows();
    expect(row.is_late).toBe(true);
  });

  test('cezalı politikada pencere dışında → 403 DEADLINE_PASSED', async () => {
    await pool.query(
      "UPDATE assignments SET late_policy = 'penalty', late_window_hours = 24, late_penalty_percent = 10 WHERE id = $1",
      [assignment.id]);
    clock = new Date(DUE.getTime() + 25 * 3600 * 1000);
    const res = await upload(ali);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DEADLINE_PASSED');
  });
});

describe('uygulamaya bağlı uç (src/app.js)', () => {
  test('POST /api/assignments/:id/submissions gerçek uygulamada çalışır', async () => {
    // Gerçek saatle çalışır: ödevin teslim tarihini ileri al
    await pool.query("UPDATE assignments SET due_at = now() + interval '1 day' WHERE id = $1", [assignment.id]);
    const realApp = require('../src/app');
    const res = await upload(ali, PDF, 'odev1.pdf', assignment.id, realApp);
    expect(res.status).toBe(201);
    expect(res.body.submission.version).toBe(1);
  });
});

describe('transaction', () => {
  test('createSubmission hata verirse 500, dosya silinir, satır kalmaz', async () => {
    const failingApp = buildApp({ createSubmission: async () => { throw new Error('veritabanı hatası'); } });
    const res = await upload(ali, PDF, 'odev1.pdf', assignment.id, failingApp);
    expect(res.status).toBe(500);
    expect(ls('submissions')).toHaveLength(0);
    expect(await submissionRows()).toHaveLength(0);
  });

  test('dosya satırı eklenemezse teslim satırı da geri alınır', async () => {
    // Aynı teslim id'sine ikinci dosya UNIQUE(submission_id) ile reddedilir
    const { rows: [existing] } = await pool.query(
      'INSERT INTO submissions (assignment_id, student_id) VALUES ($1, $2) RETURNING *', [assignment.id, ali.id]);
    await pool.query(
      `INSERT INTO submission_files (submission_id, stored_name, original_name, ext, size_bytes, checksum_sha256)
       VALUES ($1, $2, 'eski.pdf', 'pdf', 1, $3)`, [existing.id, crypto.randomUUID(), 'a'.repeat(64)]);
    const reusingApp = buildApp({
      createSubmission: async (tx, args) => {
        await createSubmission(tx, args);
        return { id: existing.id, version: 1, isLate: false, submittedAt: new Date() };
      },
    });
    const res = await upload(ali, PDF, 'odev1.pdf', assignment.id, reusingApp);
    expect(res.status).toBe(500);
    expect(await submissionRows()).toHaveLength(1);
    expect(ls('submissions')).toHaveLength(0);
  });
});

describe('dosya kuralları ödevin kendi satırından', () => {
  test('ödevin izin vermediği uzantı → 415', async () => {
    const res = await upload(ali, Buffer.from('metin\n'), 'notlar.txt');
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
  });

  test('uzantısı .pdf yapılmış .exe → 415', async () => {
    const res = await upload(ali, EXE, 'odev.pdf');
    expect(res.status).toBe(415);
    expect(res.body.error.message).toMatch(/uyuşmuyor/);
  });

  test('ödevin limitinin 1 KB üstü → 413, diskte yarım dosya kalmaz', async () => {
    const res = await upload(ali, pdfOfSize(11 * KB));
    expect(res.status).toBe(413);
    expect(res.body.error.message).toBe('Dosya en fazla 10 KB olabilir');
    await new Promise((r) => setTimeout(r, 50));
    expect(ls('tmp')).toHaveLength(0);
    expect(ls('submissions')).toHaveLength(0);
  });

  test('0 bayt → 400 EMPTY_FILE', async () => {
    const res = await upload(ali, Buffer.alloc(0));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('EMPTY_FILE');
  });

  test('limit ödeve göre değişir', async () => {
    await pool.query('UPDATE assignments SET max_file_size_bytes = $1 WHERE id = $2', [20 * KB, assignment.id]);
    expect((await upload(ali, pdfOfSize(15 * KB))).status).toBe(201);
  });

  test('hiçbir hatada veritabanında teslim satırı oluşmaz', async () => {
    await upload(ali, EXE, 'odev.pdf');
    await upload(ali, Buffer.alloc(0));
    expect(await submissionRows()).toHaveLength(0);
  });
});

describe('yetki', () => {
  test('derse kayıtlı olmayan öğrenci → 403, dosya okunmaz', async () => {
    const res = await upload(outsider);
    expect(res.status).toBe(403);
    expect(deadlineCalls).toHaveLength(0);
    expect(ls('tmp')).toHaveLength(0);
  });

  test('eğitmen teslim yapamaz → 403', async () => {
    expect((await upload(instructor)).status).toBe(403);
  });

  test('taslak ödev → 404', async () => {
    await pool.query('UPDATE assignments SET is_published = false WHERE id = $1', [assignment.id]);
    expect((await upload(ali)).status).toBe(404);
  });

  test('olmayan ödev → 404', async () => {
    expect((await upload(ali, PDF, 'odev1.pdf', 999999999)).status).toBe(404);
  });

  test('token yoksa 401', async () => {
    const res = await request(app).post(`/api/assignments/${assignment.id}/submissions`).attach('file', PDF, 'a.pdf');
    expect(res.status).toBe(401);
  });
});
