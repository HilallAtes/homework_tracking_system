// Ödevi kopyala (POST /api/assignments/:id/duplicate). Gerçek veritabanı ve geçici dosya deposu.
const fs = require('fs');
const os = require('os');
const path = require('path');

// Depo ilk kullanımda oluşturulur; app'ten önce ayarlamak yeterli
const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'duplicate-test-'));
process.env.STORAGE_DIR = STORAGE;

const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');

const DOMAIN = '@duplicate-test.local';
const DAY = 24 * 3600 * 1000;
const inDays = (d) => new Date(Date.now() + d * DAY).toISOString();
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x20)]);

async function cleanup() {
  await pool.query(
    `DELETE FROM submissions WHERE assignment_id IN (
       SELECT a.id FROM assignments a JOIN courses c ON c.id = a.course_id
        JOIN users u ON u.id = c.instructor_id WHERE u.email LIKE $1)`,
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
     VALUES ($1, 'Kopya dersi', '2026 Güz', $2, $3) RETURNING id`,
    [code, instructor.id, `${code}XXXX`.slice(0, 8)],
  );
  return row.id;
}

const as = (u) => ({ Authorization: `Bearer ${u.token}` });
const duplicate = (id, user, body) => {
  const req = request(app).post(`/api/assignments/${id}/duplicate`).set(as(user));
  return body === undefined ? req : req.send(body);
};

let hoca; let hoca2; let ali; let courseA; let courseB; let otherCourse; let source;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  courseA = await createCourse(hoca, 'DUP101');
  courseB = await createCourse(hoca, 'DUP102');
  otherCourse = await createCourse(hoca2, 'DUP201');
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)', [courseA, ali.id]);

  const res = await request(app).post(`/api/courses/${courseA}/assignments`).set(as(hoca)).send({
    title: 'Proje raporu',
    description: 'Yönergeyi okuyun.',
    dueAt: inDays(5),
    weight: 35,
    maxPoints: 50,
    allowedExtensions: ['pdf', 'zip'],
    maxFileSizeBytes: 5242880,
    latePolicy: 'penalty',
    lateWindowHours: 48,
    latePenaltyPercent: 15,
    missingCountsAsZero: false,
  });
  expect(res.status).toBe(201);
  source = res.body.assignment;
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  fs.rmSync(STORAGE, { recursive: true, force: true });
});

const SETTINGS = ['description', 'weight', 'maxPoints', 'allowedExtensions', 'maxFileSizeBytes', 'latePolicy',
  'lateWindowHours', 'latePenaltyPercent', 'missingCountsAsZero'];
const pick = (o) => Object.fromEntries(SETTINGS.map((k) => [k, o[k]]));

describe('POST /api/assignments/:id/duplicate', () => {
  test('gövdesiz: aynı derse tüm ayarlarla yeni taslak oluşturur', async () => {
    const res = await duplicate(source.id, hoca);
    expect(res.status).toBe(201);
    const copy = res.body.assignment;
    expect(copy.id).not.toBe(source.id);
    expect(pick(copy)).toEqual(pick(source));
    expect(copy).toMatchObject({
      courseId: courseA,
      title: source.title,
      dueAt: source.dueAt,
      isPublished: false,
      publishedAt: null,
      scheduledPublishAt: null,
    });
    expect(res.body.files).toEqual([]);
  });

  test('hedef ders, teslim tarihi ve başlık verilebilir', async () => {
    const dueAt = inDays(20);
    const res = await duplicate(source.id, hoca, { courseId: courseB, dueAt, title: 'Proje raporu (2. dönem)' });
    expect(res.status).toBe(201);
    expect(res.body.assignment).toMatchObject({ courseId: courseB, dueAt, title: 'Proje raporu (2. dönem)' });
    expect(pick(res.body.assignment)).toEqual(pick(source));

    const list = await request(app).get(`/api/courses/${courseB}/assignments`).set(as(hoca));
    expect(list.body.items.map((a) => a.id)).toEqual([res.body.assignment.id]);
  });

  test('yayındaki ödevden kopya taslak olur; teslimler, ek süre ve bildirim kopyalanmaz', async () => {
    await request(app).post(`/api/assignments/${source.id}/publish`).set(as(hoca)).expect(200);
    await pool.query('INSERT INTO submissions (assignment_id, student_id) VALUES ($1, $2)', [source.id, ali.id]);
    await pool.query(
      `INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1, $2, now() + interval '9 days')`,
      [source.id, ali.id],
    );

    const res = await duplicate(source.id, hoca);
    expect(res.status).toBe(201);
    const id = res.body.assignment.id;
    expect(res.body.assignment.isPublished).toBe(false);
    const counts = await pool.query(
      `SELECT (SELECT count(*) FROM submissions WHERE assignment_id = $1)::int AS submissions,
              (SELECT count(*) FROM extensions WHERE assignment_id = $1)::int AS extensions,
              (SELECT count(*) FROM notifications WHERE related_id = $1 AND kind = 'assignment_published')::int AS notes`,
      [id],
    );
    expect(counts.rows[0]).toEqual({ submissions: 0, extensions: 0, notes: 0 });

    // Öğrenci kopyayı görmez
    const one = await request(app).get(`/api/assignments/${id}`).set(as(ali));
    expect(one.status).toBe(404);
  });

  test('rubrik ölçütlerini de kopyalar', async () => {
    const criteria = [
      { title: 'İçerik', description: 'Kapsam', maxPoints: 30, levels: [{ label: 'İyi', points: 30 }, { label: 'Zayıf', points: 10 }] },
      { title: 'Biçim', maxPoints: 20 },
    ];
    const put = await request(app).put(`/api/assignments/${source.id}/rubric`).set(as(hoca)).send({ criteria });
    expect(put.status).toBe(200);

    const res = await duplicate(source.id, hoca);
    expect(res.status).toBe(201);
    const { rows } = await pool.query(
      'SELECT title, description, max_points, levels FROM rubric_criteria WHERE assignment_id = $1 ORDER BY position',
      [res.body.assignment.id],
    );
    expect(rows.map((r) => [r.title, Number(r.max_points)])).toEqual([['İçerik', 30], ['Biçim', 20]]);
    expect(rows[0].levels).toEqual([{ label: 'İyi', points: 30 }, { label: 'Zayıf', points: 10 }]);
  });

  test('yönerge dosyalarını diskte ayrı dosya olarak kopyalar', async () => {
    const up = await request(app).post(`/api/assignments/${source.id}/files`).set(as(hoca))
      .attach('file', PDF, 'yonerge.pdf');
    expect(up.status).toBe(201);

    const res = await duplicate(source.id, hoca, { courseId: courseB });
    expect(res.status).toBe(201);
    expect(res.body.files).toEqual([{ id: expect.any(Number), originalName: 'yonerge.pdf', sizeBytes: PDF.length }]);

    const { rows } = await pool.query(
      'SELECT assignment_id, stored_name, checksum_sha256, uploaded_by FROM assignment_files WHERE id = ANY($1::int[]) ORDER BY id',
      [[up.body.file.id, res.body.files[0].id]],
    );
    const [orig, copy] = rows;
    expect(copy.assignment_id).toBe(res.body.assignment.id);
    expect(copy.uploaded_by).toBe(hoca.id);
    expect(copy.checksum_sha256).toBe(orig.checksum_sha256);
    expect(copy.stored_name).not.toBe(orig.stored_name);
    const origPath = path.join(STORAGE, 'assignments', orig.stored_name);
    const copyPath = path.join(STORAGE, 'assignments', copy.stored_name);
    expect(fs.readFileSync(copyPath).equals(fs.readFileSync(origPath))).toBe(true);

    // Kaynak ödev silinse de kopyanın dosyası indirilebilir
    fs.rmSync(origPath);
    await request(app).delete(`/api/assignments/${source.id}`).set(as(hoca)).expect(204);
    const dl = await request(app).get(`/api/files/assignments/${res.body.files[0].id}`).set(as(hoca))
      .buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(dl.status).toBe(200);
    expect(dl.body.equals(PDF)).toBe(true);
  });

  test('depoda olmayan kaynak dosyada 409 FILE_MISSING döner ve ödev oluşmaz', async () => {
    const up = await request(app).post(`/api/assignments/${source.id}/files`).set(as(hoca))
      .attach('file', PDF, 'yonerge.pdf');
    const { rows: [f] } = await pool.query('SELECT stored_name FROM assignment_files WHERE id = $1', [up.body.file.id]);
    fs.rmSync(path.join(STORAGE, 'assignments', f.stored_name));

    const res = await duplicate(source.id, hoca);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('FILE_MISSING');
    const { rows } = await pool.query('SELECT id FROM assignments WHERE course_id = $1', [courseA]);
    expect(rows).toHaveLength(1);
  });

  test('teslim tarihi geçmiş kaynak yeni tarih verilmeden kopyalanamaz', async () => {
    await pool.query("UPDATE assignments SET due_at = now() - interval '1 day' WHERE id = $1", [source.id]);
    let res = await duplicate(source.id, hoca);
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('dueAt');
    res = await duplicate(source.id, hoca, { dueAt: inDays(3) });
    expect(res.status).toBe(201);
  });

  test.each([
    ['geçmiş teslim tarihi', () => ({ dueAt: inDays(-1) }), 'dueAt'],
    ['boş başlık', () => ({ title: '  ' }), 'title'],
    ['geçersiz courseId', () => ({ courseId: 'abc' }), 'courseId'],
  ])('%s → 400', async (_n, body, field) => {
    const res = await duplicate(source.id, hoca, body());
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d) => d.path)).toContain(field);
  });

  test('başka eğitmenin dersine kopyalanamaz (403), olmayan ders 404', async () => {
    let res = await duplicate(source.id, hoca, { courseId: otherCourse });
    expect(res.status).toBe(403);
    res = await duplicate(source.id, hoca, { courseId: 999999999 });
    expect(res.status).toBe(404);
  });

  test('kaynağın eğitmeni olmayan 403, öğrenci 403, oturumsuz 401, olmayan ödev 404', async () => {
    expect((await duplicate(source.id, hoca2, { courseId: otherCourse })).status).toBe(403);
    expect((await duplicate(source.id, ali)).status).toBe(403);
    expect((await request(app).post(`/api/assignments/${source.id}/duplicate`)).status).toBe(401);
    expect((await duplicate(999999999, hoca)).status).toBe(404);
  });
});
