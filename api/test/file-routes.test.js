const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Depo ilk kullanımda oluşturulur; app'ten önce ayarlamak yeterli
const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'file-routes-test-'));
process.env.STORAGE_DIR = STORAGE;

const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { getFileStore } = require('../src/files');

const DOMAIN = '@file-routes-test.local';
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x20)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(512, 0)]);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function cleanup() {
  const courses = "SELECT id FROM courses WHERE code = 'FILETEST'";
  await pool.query(`DELETE FROM submissions WHERE assignment_id IN (SELECT id FROM assignments WHERE course_id IN (${courses}))`);
  await pool.query("DELETE FROM courses WHERE code = 'FILETEST'");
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

async function createCourse(instructor, joinCode) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('FILETEST', 'Ders', '2026 Güz', $1, $2) RETURNING *`, [instructor.id, joinCode]);
  return row;
}

async function createAssignment(course, isPublished = true) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, is_published)
     VALUES ($1, 'Ödev', now() + interval '3 days', $2) RETURNING *`, [course.id, isPublished]);
  return row;
}

// Teslim yükleme ucu (#18) gelene kadar teslim dosyası depo + tablo üzerinden doğrudan eklenir
async function createSubmissionFile(assignment, student, content = PDF, originalName = 'odev1.pdf') {
  const { rows: [submission] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id) VALUES ($1, $2) RETURNING *', [assignment.id, student.id]);
  fs.mkdirSync(path.join(STORAGE, 'tmp'), { recursive: true });
  const tmpPath = path.join(STORAGE, 'tmp', crypto.randomUUID());
  fs.writeFileSync(tmpPath, content);
  const saved = await getFileStore().save('submissions', {
    path: tmpPath, size: content.length, originalname: originalName, ext: 'pdf',
  });
  const { rows: [file] } = await pool.query(
    `INSERT INTO submission_files (submission_id, stored_name, original_name, ext, size_bytes, checksum_sha256)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [submission.id, saved.storedName, saved.originalName, saved.ext, saved.sizeBytes, saved.checksum],
  );
  return file;
}

const auth = (user) => ({ Authorization: `Bearer ${user.token}` });
const ls = (dir) => (fs.existsSync(path.join(STORAGE, dir)) ? fs.readdirSync(path.join(STORAGE, dir)) : []);
// supertest varsayılan olarak ikili gövdeyi toplamaz
const binary = (req) => req.buffer(true).parse((res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});
const errorCode = (res) => JSON.parse(res.body.toString()).error.code;

let instructor;
let otherInstructor;
let ali;
let ayse;
let outsider;
let course;
let assignment;

beforeEach(async () => {
  await cleanup();
  for (const dir of ['tmp', 'submissions', 'assignments']) {
    for (const f of ls(dir)) fs.rmSync(path.join(STORAGE, dir, f));
  }
  instructor = await createUser('egitmen', 'instructor');
  otherInstructor = await createUser('baska-egitmen', 'instructor');
  ali = await createUser('ali');
  ayse = await createUser('ayse');
  outsider = await createUser('kayitsiz');
  course = await createCourse(instructor, 'FILETST1');
  await createCourse(otherInstructor, 'FILETST2');
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)',
    [course.id, ali.id, ayse.id]);
  assignment = await createAssignment(course);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  fs.rmSync(STORAGE, { recursive: true, force: true });
});

describe('POST /api/assignments/:id/files', () => {
  const upload = (user, id = assignment.id, buf = PDF, name = 'yonerge.pdf') =>
    request(app).post(`/api/assignments/${id}/files`).set(auth(user)).attach('file', buf, name);

  test('eğitmen yönerge dosyası yükler: 201, diskte UUID adıyla, satır veritabanında', async () => {
    const res = await upload(instructor, assignment.id, PDF, 'Ödev 1 — Yönerge.pdf');
    expect(res.status).toBe(201);
    expect(res.body.file).toEqual({ id: expect.any(Number), originalName: 'Ödev 1 — Yönerge.pdf', sizeBytes: PDF.length });

    const { rows: [row] } = await pool.query('SELECT * FROM assignment_files WHERE id = $1', [res.body.file.id]);
    expect(row).toMatchObject({ assignment_id: assignment.id, uploaded_by: instructor.id, ext: 'pdf', checksum_sha256: sha256(PDF) });
    expect(ls('assignments')).toEqual([row.stored_name]);
    expect(ls('tmp')).toHaveLength(0);
  });

  test('başka dersin eğitmeni → 403 ve diske hiçbir şey yazılmaz', async () => {
    const res = await upload(otherInstructor);
    expect(res.status).toBe(403);
    expect(ls('tmp')).toHaveLength(0);
    expect(ls('assignments')).toHaveLength(0);
  });

  test('öğrenci → 403', async () => {
    expect((await upload(ali)).status).toBe(403);
  });

  test('olmayan ödev → 404', async () => {
    expect((await upload(instructor, 999999999)).status).toBe(404);
  });

  test('içeriği uzantısıyla uyuşmayan dosya → 415, diskte kalmaz', async () => {
    const res = await upload(instructor, assignment.id, EXE, 'yonerge.pdf');
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    expect(ls('tmp')).toHaveLength(0);
    expect(ls('assignments')).toHaveLength(0);
  });

  test('token yoksa 401', async () => {
    const res = await request(app).post(`/api/assignments/${assignment.id}/files`).attach('file', PDF, 'a.pdf');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/files/assignments/:fileId', () => {
  let fileId;

  beforeEach(async () => {
    const res = await request(app).post(`/api/assignments/${assignment.id}/files`)
      .set(auth(instructor)).attach('file', PDF, 'Yönerge Ödev 1.pdf');
    fileId = res.body.file.id;
  });

  const download = (user, id = fileId) => binary(request(app).get(`/api/files/assignments/${id}`).set(auth(user)));

  test('kayıtlı öğrenci orijinal adla indirir', async () => {
    const res = await download(ali);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PDF);
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    expect(res.headers['content-disposition']).toContain("filename*=UTF-8''Y%C3%B6nerge%20%C3%96dev%201.pdf");
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  test('dersin eğitmeni indirir', async () => {
    expect((await download(instructor)).status).toBe(200);
  });

  test('derse kayıtlı olmayan öğrenci → 403', async () => {
    expect((await download(outsider)).status).toBe(403);
  });

  test('başka dersin eğitmeni → 403', async () => {
    expect((await download(otherInstructor)).status).toBe(403);
  });

  test('taslak ödevin dosyası öğrenciye 404, eğitmene 200', async () => {
    await pool.query('UPDATE assignments SET is_published = false WHERE id = $1', [assignment.id]);
    expect((await download(ali)).status).toBe(404);
    expect((await download(instructor)).status).toBe(200);
  });

  test('olmayan dosya → 404, geçersiz id → 400', async () => {
    expect((await download(ali, 999999999)).status).toBe(404);
    expect((await download(ali, 'abc')).status).toBe(400);
  });
});

describe('GET /api/files/submissions/:fileId', () => {
  let aliFile;

  beforeEach(async () => {
    aliFile = await createSubmissionFile(assignment, ali, PDF, 'Ali Yılmaz - Ödev 1.pdf');
  });

  const download = (user, id = aliFile.id) => binary(request(app).get(`/api/files/submissions/${id}`).set(auth(user)));

  test('dosyanın sahibi öğrenci indirir; içerik ve checksum aynı', async () => {
    const res = await download(ali);
    expect(res.status).toBe(200);
    expect(sha256(res.body)).toBe(aliFile.checksum_sha256);
    expect(res.headers['content-disposition']).toContain('filename*=UTF-8');
  });

  test('dersin eğitmeni indirir', async () => {
    expect((await download(instructor)).status).toBe(200);
  });

  test("öğrenci B, öğrenci A'nın dosya id'siyle indiremez → 403", async () => {
    const res = await download(ayse);
    expect(res.status).toBe(403);
    expect(errorCode(res)).toBe('FORBIDDEN');
  });

  test('başka dersin eğitmeni ve kayıtsız öğrenci → 403', async () => {
    expect((await download(otherInstructor)).status).toBe(403);
    expect((await download(outsider)).status).toBe(403);
  });

  test('satır var ama diskteki dosya yoksa 404', async () => {
    fs.rmSync(path.join(STORAGE, 'submissions', aliFile.stored_name));
    const res = await download(ali);
    expect(res.status).toBe(404);
    expect(errorCode(res)).toBe('NOT_FOUND');
  });

  test('token yoksa 401', async () => {
    expect((await request(app).get(`/api/files/submissions/${aliFile.id}`)).status).toBe(401);
  });
});

test('storage klasörüne doğrudan URL ile erişilemez → 404', async () => {
  const file = await createSubmissionFile(assignment, ali);
  for (const url of [`/storage/submissions/${file.stored_name}`, `/submissions/${file.stored_name}`,
    `/api/storage/submissions/${file.stored_name}`]) {
    expect((await request(app).get(url).set(auth(ali))).status).toBe(404);
  }
});
