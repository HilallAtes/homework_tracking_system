// Akran değerlendirmesi (/api/assignments/:id/peer-review/*, /api/peer-reviews/:id).
// Test verisi doğrudan SQL ile kurulur; her test kendi dersini oluşturur, seed'e dokunulmaz.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'peer-review-test-'));
process.env.STORAGE_DIR = STORAGE;

const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { getFileStore } = require('../src/files');

const DOMAIN = '@peer-review-test.local';
const DAY = 24 * 3600 * 1000;
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1024, 0x20)]);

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
const future = (days) => new Date(Date.now() + days * DAY).toISOString();

let hoca; let hoca2; let students; let dis; let courseId;

async function makeAssignment({
  dueInDays = -1, kind = 'file', isGroup = false, published = true,
} = {}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, is_published, kind, is_group)
     VALUES ($1, 'Deneme yazısı', now() + make_interval(secs => $2), $3, $4, $5) RETURNING id`,
    [courseId, (dueInDays * DAY) / 1000, published, kind, isGroup],
  );
  return row.id;
}

// Teslim + dosya satırı (diskteki dosya yalnızca indirme testinde gerekir)
async function submit(assignmentId, student, { version = 1, real = false } = {}) {
  const { rows: [s] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id, version) VALUES ($1, $2, $3) RETURNING id',
    [assignmentId, student.id, version],
  );
  let storedName = crypto.randomUUID();
  if (real) {
    fs.mkdirSync(path.join(STORAGE, 'tmp'), { recursive: true });
    const tmpPath = path.join(STORAGE, 'tmp', crypto.randomUUID());
    fs.writeFileSync(tmpPath, PDF);
    const saved = await getFileStore().save('submissions', {
      path: tmpPath, size: PDF.length, originalname: 'yazi.pdf', ext: 'pdf',
    });
    storedName = saved.storedName;
  }
  const { rows: [f] } = await pool.query(
    `INSERT INTO submission_files (submission_id, stored_name, original_name, ext, size_bytes, checksum_sha256)
     VALUES ($1, $2, 'yazi.pdf', 'pdf', $3, $4) RETURNING id`,
    [s.id, storedName, PDF.length, '0'.repeat(64)],
  );
  return { submissionId: s.id, fileId: f.id };
}

const settingsUrl = (a) => `/api/assignments/${a}/peer-review/settings`;
const enable = (a, body = {}, user = hoca) => request(app).put(settingsUrl(a)).set(as(user)).send({
  reviewsPerStudent: 2, anonymous: true, reviewDueAt: future(5), useRubric: false, ...body,
});
const distribute = (a, user = hoca) => request(app).post(`/api/assignments/${a}/peer-review/distribute`).set(as(user));
const myTasks = (a, user) => request(app).get(`/api/assignments/${a}/peer-review/my-tasks`).set(as(user));
const received = (a, user) => request(app).get(`/api/assignments/${a}/peer-review/received`).set(as(user));
const overview = (a, user = hoca) => request(app).get(`/api/assignments/${a}/peer-review/overview`).set(as(user));
const review = (id, user, body) => request(app).put(`/api/peer-reviews/${id}`).set(as(user)).send(body);

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  students = [];
  for (const name of ['ali', 'ayse', 'can', 'deniz', 'ece']) students.push(await createUser(name, 'student'));
  dis = await createUser('dis', 'student');
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('PR101', 'Akran dersi', '2026 Güz', $1, 'PR101XXX') RETURNING id`,
    [hoca.id],
  );
  courseId = c.id;
  for (const s of students) {
    await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)', [courseId, s.id]);
  }
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  fs.rmSync(STORAGE, { recursive: true, force: true });
});

describe('ayarlar', () => {
  test('eğitmen açar ve günceller; doğrulama ve yetki', async () => {
    const a = await makeAssignment({ dueInDays: 2 });
    const get0 = await request(app).get(settingsUrl(a)).set(as(hoca));
    expect(get0.body).toEqual({ eligible: true, hasRubric: false, settings: null });

    // Değerlendirme son tarihi teslim tarihinden sonra olmalı
    expect((await enable(a, { reviewDueAt: future(1) })).status).toBe(400);
    expect((await enable(a, { reviewsPerStudent: 6 })).status).toBe(400);
    expect((await enable(a, { reviewsPerStudent: 0 })).status).toBe(400);
    // Rubrik yokken rubrik seçilemez
    expect((await enable(a, { useRubric: true })).status).toBe(400);

    const put = await enable(a, { reviewsPerStudent: 3 });
    expect(put.status).toBe(201);
    expect(put.body.settings).toMatchObject({
      assignmentId: a, reviewsPerStudent: 3, anonymous: true, useRubric: false, distributedAt: null,
    });
    const upd = await enable(a, { anonymous: false });
    expect(upd.status).toBe(200);
    expect(upd.body.settings.anonymous).toBe(false);
    expect((await request(app).get(settingsUrl(a)).set(as(hoca))).body.settings.reviewsPerStudent).toBe(2);

    expect((await enable(a, {}, students[0])).status).toBe(403);
    expect((await enable(a, {}, hoca2)).status).toBe(403);
    expect((await request(app).get(settingsUrl(a)).set(as(students[0]))).status).toBe(403);

    // Kapatma: ayar ve görevler silinir
    expect((await request(app).delete(settingsUrl(a)).set(as(hoca))).status).toBe(204);
    expect((await request(app).delete(settingsUrl(a)).set(as(hoca))).status).toBe(404);
    expect((await myTasks(a, students[0])).body).toEqual({ enabled: false, settings: null, items: [] });
  });

  test('grup ödevi ve quiz uygun değil; açıkken grup ödevine çevrilemez', async () => {
    const g = await makeAssignment({ dueInDays: 2, isGroup: true });
    const q = await makeAssignment({ dueInDays: 2, kind: 'quiz' });
    expect((await enable(g)).status).toBe(409);
    expect((await enable(q)).status).toBe(409);
    expect((await request(app).get(settingsUrl(g)).set(as(hoca))).body.eligible).toBe(false);

    const a = await makeAssignment({ dueInDays: 2 });
    await enable(a);
    const patch = await request(app).patch(`/api/assignments/${a}`).set(as(hoca)).send({ isGroup: true });
    expect(patch.status).toBe(409);
    expect(patch.body.error.code).toBe('PEER_REVIEW_ENABLED');
  });
});

describe('dağıtım', () => {
  test('dengeli: her öğrenci N teslim değerlendirir ve N değerlendirme alır, kendi teslimi asla; son sürüm', async () => {
    const a = await makeAssignment({ dueInDays: 2 });
    const subs = new Map();
    for (const s of students.slice(0, 4)) subs.set(s.id, (await submit(a, s)).submissionId);
    // ali yeniden teslim etti: yalnızca son sürüm dağıtılır
    const latest = (await submit(a, students[0], { version: 2 })).submissionId;
    subs.set(students[0].id, latest);
    await enable(a, { reviewsPerStudent: 2 });

    const res = await distribute(a);
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(8);
    expect(res.body.settings.distributedAt).toMatch(/Z$/);

    const { rows } = await pool.query(
      `SELECT pr.reviewer_id, pr.submission_id, s.student_id AS author_id
         FROM peer_review_assignments pr JOIN submissions s ON s.id = pr.submission_id WHERE pr.assignment_id = $1`,
      [a],
    );
    const given = new Map(); const got = new Map();
    for (const r of rows) {
      expect(r.reviewer_id).not.toBe(r.author_id);
      expect(r.submission_id).toBe(subs.get(r.author_id));
      given.set(r.reviewer_id, (given.get(r.reviewer_id) || 0) + 1);
      got.set(r.author_id, (got.get(r.author_id) || 0) + 1);
    }
    for (const s of students.slice(0, 4)) {
      expect(given.get(s.id)).toBe(2);
      expect(got.get(s.id)).toBe(2);
    }
    // Teslim etmeyen öğrenciye görev yok
    expect((await myTasks(a, students[4])).body.items).toEqual([]);

    // Bildirim mevcut türle gider
    const { rows: notes } = await pool.query(
      "SELECT title, related_id FROM notifications WHERE user_id = $1 AND kind = 'assignment_published'",
      [students[1].id],
    );
    expect(notes).toEqual([{ title: 'Akran değerlendirmesi: Deneme yazısı', related_id: a }]);

    // Yeniden dağıtım eksik yoksa bir şey eklemez; geç teslim eden eklenir
    expect((await distribute(a)).body.created).toBe(0);
    await submit(a, students[4]);
    const again = await distribute(a);
    expect(again.body.created).toBeGreaterThanOrEqual(2);
    const ece = await myTasks(a, students[4]);
    expect(ece.body.items).toHaveLength(2);

    expect((await distribute(a, students[0])).status).toBe(403);
    expect((await distribute(a, hoca2)).status).toBe(403);
  });

  test('N, teslim edenlerin sayısından fazlaysa kırpılır; teslim tarihi geçince otomatik dağıtılır', async () => {
    const a = await makeAssignment({ dueInDays: -1 });
    await submit(a, students[0]);
    await submit(a, students[1]);
    await enable(a, { reviewsPerStudent: 5 });
    // Öğrencinin ilk erişimi dağıtımı tetikler
    const res = await myTasks(a, students[0]);
    expect(res.status).toBe(200);
    expect(res.body.enabled).toBe(true);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.settings.distributedAt).not.toBeNull();
    expect((await myTasks(a, students[1])).body.items).toHaveLength(1);
  });

  test('teslim tarihi gelmeden otomatik dağıtım olmaz', async () => {
    const a = await makeAssignment({ dueInDays: 2 });
    await submit(a, students[0]);
    await submit(a, students[1]);
    await enable(a);
    const res = await myTasks(a, students[0]);
    expect(res.body.items).toEqual([]);
    expect(res.body.settings.distributedAt).toBeNull();
  });
});

describe('değerlendirme', () => {
  async function setup(settings = {}) {
    const a = await makeAssignment({ dueInDays: -1 });
    const files = new Map();
    for (const s of students.slice(0, 3)) files.set(s.id, await submit(a, s, { real: true }));
    await enable(a, { reviewsPerStudent: 1, ...settings });
    await distribute(a);
    return { a, files };
  }

  test('basit puan: gönder, güncelle; anonim alınan değerlendirme; eğitmen özeti adları gösterir', async () => {
    const { a, files } = await setup();
    const [ali] = students;
    const tasks = await myTasks(a, ali);
    expect(tasks.body).toMatchObject({ enabled: true, mode: 'score', canReview: true });
    expect(tasks.body.items).toHaveLength(1);
    const task = tasks.body.items[0];
    expect(task.author).toBeNull();
    expect(task.label).toBe('Teslim 1');
    expect(task.submittedAt).toBeNull();

    // Atanan teslimin dosyası indirilebilir; atanmamış teslimin dosyası indirilemez
    const authorId = [...files.entries()].find(([, f]) => f.submissionId === task.submission.id)[0];
    const otherId = students.slice(0, 3).map((s) => s.id).find((id) => id !== authorId && id !== ali.id);
    expect(task.submission.file.id).toBe(files.get(authorId).fileId);
    const dl = await request(app).get(`/api/files/submissions/${task.submission.file.id}`).set(as(ali));
    expect(dl.status).toBe(200);
    const nope = await request(app).get(`/api/files/submissions/${files.get(otherId).fileId}`).set(as(ali));
    expect(nope.status).toBe(403);
    expect((await request(app).get(`/api/files/submissions/${task.submission.file.id}`).set(as(dis))).status).toBe(403);

    // Doğrulama ve yetki
    expect((await review(task.id, ali, { comment: 'puansız' })).status).toBe(400);
    expect((await review(task.id, ali, { score: 6 })).status).toBe(400);
    expect((await review(task.id, students[1], { score: 3 })).status).toBe(404);
    expect((await review(task.id, hoca, { score: 3 })).status).toBe(404);
    expect((await review(999999999, ali, { score: 3 })).status).toBe(404);

    const ok = await review(task.id, ali, { score: 4, comment: '  Güzel giriş  ' });
    expect(ok.status).toBe(200);
    expect(ok.body.review).toMatchObject({ id: task.id, score: 4, comment: 'Güzel giriş' });
    expect(ok.body.review.submittedAt).toMatch(/Z$/);
    expect((await review(task.id, ali, { score: 5, comment: 'Daha iyi' })).body.review.score).toBe(5);

    // Yazar alınan değerlendirmeyi görür; anonimde değerlendirici gizli
    const author = students.find((s) => s.id === authorId);
    const rec = await received(a, author);
    expect(rec.status).toBe(200);
    expect(rec.body.items).toHaveLength(1);
    expect(rec.body.items[0]).toMatchObject({ score: 5, comment: 'Daha iyi', reviewer: null, label: 'Değerlendirici 1' });
    expect(JSON.stringify(rec.body)).not.toContain('"ali"');

    // Eğitmen özeti: adlar her zaman görünür, tamamlanma istatistiği
    const ov = await overview(a);
    expect(ov.status).toBe(200);
    expect(ov.body.stats).toEqual({ totalTasks: 3, completedTasks: 1, completionRate: 33 });
    const item = ov.body.items.find((i) => i.id === task.id);
    expect(item.reviewer).toEqual({ id: ali.id, fullName: 'ali' });
    expect(item.author.id).toBe(authorId);
    const authorRow = ov.body.students.find((s) => s.student.id === authorId);
    expect(authorRow).toMatchObject({ received: 1, averageReceived: 5 });
    expect((await overview(a, students[0])).status).toBe(403);
    expect((await overview(a, hoca2)).status).toBe(403);

    // Biçim değişikliği gönderilmiş değerlendirme varken yapılamaz
    await pool.query('INSERT INTO rubric_criteria (assignment_id, position, title, max_points) VALUES ($1, 0, $2, 100)', [a, 'Genel']);
    expect((await enable(a, { reviewsPerStudent: 1, useRubric: true })).status).toBe(409);

    // Son tarih geçince değerlendirme kapanır
    await pool.query("UPDATE peer_review_settings SET review_due_at = now() - interval '1 minute' WHERE assignment_id = $1", [a]);
    const closed = await review(task.id, ali, { score: 3 });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe('REVIEW_CLOSED');
    expect((await myTasks(a, ali)).body.canReview).toBe(false);
  });

  test('anonim değilse yazar ve değerlendirici adları görünür', async () => {
    const { a } = await setup({ anonymous: false });
    const [ali] = students;
    const task = (await myTasks(a, ali)).body.items[0];
    expect(task.author).toEqual(expect.objectContaining({ fullName: expect.any(String) }));
    await review(task.id, ali, { score: 3 });
    const author = students.find((s) => s.id === task.author.id);
    const rec = await received(a, author);
    expect(rec.body.items[0].reviewer).toEqual({ id: ali.id, fullName: 'ali' });
  });

  test('rubrik modu: her ölçüt puanlanmalı, azami puan aşılamaz; puan toplamdır', async () => {
    const a = await makeAssignment({ dueInDays: -1 });
    const { rows: crit } = await pool.query(
      `INSERT INTO rubric_criteria (assignment_id, position, title, max_points)
       VALUES ($1, 0, 'İçerik', 60), ($1, 1, 'Dil', 40) RETURNING id`,
      [a],
    );
    for (const s of students.slice(0, 2)) await submit(a, s);
    expect((await enable(a, { reviewsPerStudent: 1, useRubric: true })).status).toBe(201);
    await distribute(a);
    const tasks = await myTasks(a, students[0]);
    expect(tasks.body.mode).toBe('rubric');
    expect(tasks.body.criteria.map((c) => c.title)).toEqual(['İçerik', 'Dil']);
    const { id } = tasks.body.items[0];

    expect((await review(id, students[0], { rubricScores: [{ criterionId: crit[0].id, points: 50 }] })).status).toBe(400);
    expect((await review(id, students[0], {
      rubricScores: [{ criterionId: crit[0].id, points: 61 }, { criterionId: crit[1].id, points: 10 }],
    })).status).toBe(400);
    const ok = await review(id, students[0], {
      rubricScores: [{ criterionId: crit[1].id, points: 30.5 }, { criterionId: crit[0].id, points: 50, comment: 'İyi' }],
      comment: 'Genel olarak iyi',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.review.score).toBe(80.5);
    expect(ok.body.review.rubricScores).toEqual([
      { criterionId: crit[0].id, points: 50, comment: 'İyi' },
      { criterionId: crit[1].id, points: 30.5, comment: '' },
    ]);
  });

  test('akran puanı nota ve ortalamaya girmez; kayıtsız/atanmamış öğrenci erişemez', async () => {
    const { a } = await setup();
    const task = (await myTasks(a, students[0])).body.items[0];
    await review(task.id, students[0], { score: 5 });
    const { rows } = await pool.query(
      'SELECT g.id FROM grades g JOIN submissions s ON s.id = g.submission_id WHERE s.assignment_id = $1',
      [a],
    );
    expect(rows).toEqual([]);
    expect((await myTasks(a, dis)).status).toBe(403);
    expect((await received(a, dis)).status).toBe(403);
    expect((await myTasks(a, hoca)).status).toBe(403);
    // Ödev başka öğrencilere atanırsa görev 404 olur
    await pool.query('INSERT INTO assignment_assignees (assignment_id, student_id) VALUES ($1, $2)', [a, students[1].id]);
    expect((await myTasks(a, students[0])).status).toBe(404);
    expect((await review(task.id, students[0], { score: 2 })).status).toBe(404);
  });
});
