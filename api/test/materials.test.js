// Ders materyalleri: konular, materyal CRUD, taslak/yayın görünürlüğü, bildirim, "görüldü" takibi,
// dosya yükleme/indirme yetkileri ve ödevin konuya bağlanması.
// Gerçek veritabanı gerekir. Her test kendi dersini/kullanıcılarını oluşturur; seed verisine dokunulmaz.
const fs = require('fs');
const os = require('os');
const path = require('path');

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'materials-test-'));
process.env.STORAGE_DIR = STORAGE;

const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { getFileStore } = require('../src/files');

const DOMAIN = '@materials-test.local';
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1024, 0x20)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(512, 0)]);

async function cleanup() {
  await pool.query(
    'DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)',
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

let hoca; let hoca2; let ali; let veli; let dis; let admin; let courseId; let otherCourseId;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  dis = await createUser('dis', 'student'); // derse kayıtsız
  admin = await createUser('admin', 'admin');
  courseId = await createCourse(hoca, 'MT101');
  otherCourseId = await createCourse(hoca2, 'MT202');
  await enroll(courseId, ali);
  await enroll(courseId, veli);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  fs.rmSync(STORAGE, { recursive: true, force: true });
});

async function addTopic(title, course = courseId, user = hoca) {
  const res = await request(app).post(`/api/courses/${course}/topics`).set(as(user)).send({ title });
  expect(res.status).toBe(201);
  return res.body.topic;
}

async function addMaterial(over = {}) {
  const res = await request(app).post(`/api/courses/${courseId}/materials`).set(as(hoca))
    .send({ title: 'Slaytlar', ...over });
  expect(res.status).toBe(201);
  return res.body.material;
}

const topicTitles = async (user = hoca) => {
  const res = await request(app).get(`/api/courses/${courseId}/topics`).set(as(user));
  expect(res.status).toBe(200);
  return res.body.items.map((t) => t.title);
};

describe('Konular', () => {
  test('eğitmen konu ekler (sona), öğrenci listeyi görür; kayıtsız/admin 403', async () => {
    const t1 = await addTopic('  1. Hafta: Giriş  ');
    const t2 = await addTopic('2. Hafta: Diziler');
    expect(t1).toMatchObject({ courseId, title: '1. Hafta: Giriş', position: 0 });
    expect(t2.position).toBe(1);
    expect(await topicTitles(ali)).toEqual(['1. Hafta: Giriş', '2. Hafta: Diziler']);

    for (const u of [dis, admin, hoca2]) {
      const res = await request(app).get(`/api/courses/${courseId}/topics`).set(as(u));
      expect(res.status).toBe(403);
    }
    const bad = await request(app).post(`/api/courses/${courseId}/topics`).set(as(ali)).send({ title: 'X' });
    expect(bad.status).toBe(403);
    const empty = await request(app).post(`/api/courses/${courseId}/topics`).set(as(hoca)).send({ title: '  ' });
    expect(empty.status).toBe(400);
  });

  test('PATCH position ile yeniden sıralama ve başlık değiştirme', async () => {
    const a = await addTopic('A');
    await addTopic('B');
    const c = await addTopic('C');

    let res = await request(app).patch(`/api/topics/${c.id}`).set(as(hoca)).send({ position: 0 });
    expect(res.status).toBe(200);
    expect(res.body.topic.position).toBe(0);
    expect(await topicTitles()).toEqual(['C', 'A', 'B']);

    res = await request(app).patch(`/api/topics/${a.id}`).set(as(hoca)).send({ position: 99, title: 'A2' });
    expect(res.status).toBe(200);
    expect(res.body.topic).toMatchObject({ title: 'A2', position: 2 });
    expect(await topicTitles()).toEqual(['C', 'B', 'A2']);

    const forbidden = await request(app).patch(`/api/topics/${a.id}`).set(as(hoca2)).send({ title: 'x' });
    expect(forbidden.status).toBe(403);
    const missing = await request(app).patch('/api/topics/999999999').set(as(hoca)).send({ title: 'x' });
    expect(missing.status).toBe(404);
  });

  test('konu silinince materyal ve ödev konusuz kalır', async () => {
    const t = await addTopic('Silinecek');
    const m = await addMaterial({ topicId: t.id });
    const due = new Date(Date.now() + 7 * 86400000).toISOString();
    const a = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca))
      .send({ title: 'Ödev', dueAt: due, topicId: t.id });
    expect(a.status).toBe(201);
    expect(a.body.assignment.topicId).toBe(t.id);

    const del = await request(app).delete(`/api/topics/${t.id}`).set(as(hoca));
    expect(del.status).toBe(204);
    const mat = await request(app).get(`/api/materials/${m.id}`).set(as(hoca));
    expect(mat.body.material.topicId).toBeNull();
    const asg = await request(app).get(`/api/assignments/${a.body.assignment.id}`).set(as(hoca));
    expect(asg.body.assignment.topicId).toBeNull();
  });
});

describe('Ödevin konuya bağlanması', () => {
  test('PATCH topicId; başka dersin konusu 400', async () => {
    const t = await addTopic('Hafta 1');
    const foreign = await addTopic('Yabancı', otherCourseId, hoca2);
    const due = new Date(Date.now() + 7 * 86400000).toISOString();
    const { body } = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca))
      .send({ title: 'Ödev', dueAt: due });
    expect(body.assignment.topicId).toBeNull();

    let res = await request(app).patch(`/api/assignments/${body.assignment.id}`).set(as(hoca)).send({ topicId: t.id });
    expect(res.status).toBe(200);
    expect(res.body.assignment.topicId).toBe(t.id);

    res = await request(app).patch(`/api/assignments/${body.assignment.id}`).set(as(hoca)).send({ topicId: foreign.id });
    expect(res.status).toBe(400);

    res = await request(app).patch(`/api/assignments/${body.assignment.id}`).set(as(hoca)).send({ topicId: null });
    expect(res.body.assignment.topicId).toBeNull();
  });
});

describe('Materyaller', () => {
  test('taslak materyali öğrenci görmez; yayınlayınca bildirim gider (bir kez)', async () => {
    const t = await addTopic('1. Hafta');
    const m = await addMaterial({
      title: 'Giriş slaytları',
      description: 'Okuyun',
      links: ['https://example.com/video', 'http://example.org'],
      topicId: t.id,
    });
    expect(m).toMatchObject({
      courseId,
      topicId: t.id,
      isPublished: false,
      publishedAt: null,
      links: ['https://example.com/video', 'http://example.org'],
      files: [],
      viewCount: 0,
      studentCount: 2,
      author: { id: hoca.id, fullName: 'hoca' },
    });

    let list = await request(app).get(`/api/courses/${courseId}/materials`).set(as(ali));
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([]);
    const hidden = await request(app).get(`/api/materials/${m.id}`).set(as(ali));
    expect(hidden.status).toBe(404);

    const pub = await request(app).patch(`/api/materials/${m.id}`).set(as(hoca)).send({ isPublished: true });
    expect(pub.status).toBe(200);
    expect(pub.body.material.isPublished).toBe(true);
    expect(pub.body.material.publishedAt).toEqual(expect.any(String));

    const { rows } = await pool.query(
      `SELECT user_id, title, related_id FROM notifications
       WHERE kind = 'material_posted' AND user_id = ANY($1::int[]) ORDER BY user_id`,
      [[ali.id, veli.id, dis.id]],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ title: 'Yeni materyal (MT101): Giriş slaytları', related_id: courseId });

    // Yayından kaldırıp yeniden yayınlamak tekrar bildirmez
    await request(app).patch(`/api/materials/${m.id}`).set(as(hoca)).send({ isPublished: false });
    await request(app).patch(`/api/materials/${m.id}`).set(as(hoca)).send({ isPublished: true });
    const { rows: again } = await pool.query(
      "SELECT 1 FROM notifications WHERE kind = 'material_posted' AND user_id = $1",
      [ali.id],
    );
    expect(again).toHaveLength(1);

    list = await request(app).get(`/api/courses/${courseId}/materials`).set(as(ali));
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ id: m.id, viewedAt: null });
    expect(list.body.items[0]).not.toHaveProperty('viewCount');
  });

  test('doğrudan yayınlanarak oluşturulan materyal bildirim gönderir', async () => {
    await addMaterial({ title: 'Hemen', isPublished: true });
    const { rows } = await pool.query(
      "SELECT 1 FROM notifications WHERE kind = 'material_posted' AND user_id = ANY($1::int[])",
      [[ali.id, veli.id]],
    );
    expect(rows).toHaveLength(2);
  });

  test('doğrulama: http/https dışı bağlantı, boş başlık, başka dersin konusu 400', async () => {
    const foreign = await addTopic('Yabancı', otherCourseId, hoca2);
    for (const body of [
      { title: 'X', links: ['javascript:alert(1)'] },
      { title: 'X', links: ['ftp://example.com/a'] },
      { title: 'X', links: ['example.com'] },
      { title: '   ' },
      { title: 'X', topicId: foreign.id },
    ]) {
      const res = await request(app).post(`/api/courses/${courseId}/materials`).set(as(hoca)).send(body);
      expect(res.status).toBe(400);
    }
  });

  test('yetki: öğrenci/başka eğitmen oluşturamaz/düzenleyemez; kayıtsız ve admin 403', async () => {
    const m = await addMaterial({ isPublished: true });
    let res = await request(app).post(`/api/courses/${courseId}/materials`).set(as(ali)).send({ title: 'X' });
    expect(res.status).toBe(403);
    res = await request(app).patch(`/api/materials/${m.id}`).set(as(ali)).send({ title: 'X' });
    expect(res.status).toBe(403);
    res = await request(app).delete(`/api/materials/${m.id}`).set(as(hoca2));
    expect(res.status).toBe(403);
    for (const u of [dis, admin]) {
      res = await request(app).get(`/api/materials/${m.id}`).set(as(u));
      expect(res.status).toBe(403);
      res = await request(app).get(`/api/courses/${courseId}/materials`).set(as(u));
      expect(res.status).toBe(403);
    }
  });

  test('görüldü takibi: öğrenci açınca sayılır, eğitmen sayıyı ve listeyi görür', async () => {
    const m = await addMaterial({ isPublished: true });
    const open = await request(app).get(`/api/materials/${m.id}`).set(as(ali));
    expect(open.status).toBe(200);
    expect(open.body.material.viewedAt).toEqual(expect.any(String));
    await request(app).get(`/api/materials/${m.id}`).set(as(ali)); // ikinci açılış sayıyı artırmaz
    await request(app).get(`/api/materials/${m.id}`).set(as(hoca)); // eğitmen sayılmaz

    const list = await request(app).get(`/api/courses/${courseId}/materials`).set(as(hoca));
    expect(list.body.items[0]).toMatchObject({ viewCount: 1, studentCount: 2 });

    const views = await request(app).get(`/api/materials/${m.id}/views`).set(as(hoca));
    expect(views.status).toBe(200);
    expect(views.body.items).toHaveLength(2);
    expect(views.body.items[0]).toMatchObject({ student: { id: ali.id }, viewedAt: expect.any(String) });
    expect(views.body.items[1]).toMatchObject({ student: { id: veli.id }, viewedAt: null });

    const forbidden = await request(app).get(`/api/materials/${m.id}/views`).set(as(ali));
    expect(forbidden.status).toBe(403);
  });

  test('materyal sırası ve konu değiştirme (yeni konunun sonuna gider)', async () => {
    const t1 = await addTopic('T1');
    const t2 = await addTopic('T2');
    const a = await addMaterial({ title: 'A', topicId: t1.id });
    const b = await addMaterial({ title: 'B', topicId: t1.id });
    const c = await addMaterial({ title: 'C', topicId: t2.id });
    expect([a.position, b.position, c.position]).toEqual([0, 1, 0]);

    let res = await request(app).patch(`/api/materials/${b.id}`).set(as(hoca)).send({ position: 0 });
    expect(res.body.material.position).toBe(0);
    res = await request(app).patch(`/api/materials/${a.id}`).set(as(hoca)).send({ topicId: t2.id });
    expect(res.body.material).toMatchObject({ topicId: t2.id, position: 1 });

    const list = await request(app).get(`/api/courses/${courseId}/materials`).set(as(hoca));
    const order = (topicId) => list.body.items.filter((m) => m.topicId === topicId).map((m) => m.title);
    expect(order(t1.id)).toEqual(['B']);
    expect(order(t2.id)).toEqual(['C', 'A']);
  });
});

describe('Materyal dosyaları', () => {
  const upload = (user, id, buf = PDF, name = 'slayt.pdf') =>
    request(app).post(`/api/materials/${id}/files`).set(as(user)).attach('file', buf, name);

  test('eğitmen yükler; öğrenci yalnızca yayındaki materyalin dosyasını indirir ve görüldü sayılır', async () => {
    const m = await addMaterial();
    const up = await upload(hoca, m.id, PDF, 'Hafta 1 — Slayt.pdf');
    expect(up.status).toBe(201);
    expect(up.body.file).toMatchObject({ originalName: 'Hafta 1 — Slayt.pdf', sizeBytes: PDF.length });
    const fileId = up.body.file.id;

    const { rows: [row] } = await pool.query('SELECT stored_name FROM material_files WHERE id = $1', [fileId]);
    const diskPath = getFileStore().pathOf('materials', row.stored_name);
    expect(fs.existsSync(diskPath)).toBe(true);

    // Taslak: öğrenci 404, kayıtsız 403, eğitmen 200
    expect((await request(app).get(`/api/files/materials/${fileId}`).set(as(ali))).status).toBe(404);
    expect((await request(app).get(`/api/files/materials/${fileId}`).set(as(dis))).status).toBe(403);
    expect((await request(app).get(`/api/files/materials/${fileId}`).set(as(hoca2))).status).toBe(403);
    const own = await request(app).get(`/api/files/materials/${fileId}`).set(as(hoca));
    expect(own.status).toBe(200);
    expect(own.headers['content-disposition']).toMatch(/^attachment;/);

    await request(app).patch(`/api/materials/${m.id}`).set(as(hoca)).send({ isPublished: true });
    const dl = await request(app).get(`/api/files/materials/${fileId}`).set(as(ali));
    expect(dl.status).toBe(200);
    const list = await request(app).get(`/api/courses/${courseId}/materials`).set(as(hoca));
    expect(list.body.items[0].viewCount).toBe(1);
    expect(list.body.items[0].files).toEqual([expect.objectContaining({ id: fileId })]);

    // Dosyayı silme diskten de kaldırır
    const del = await request(app).delete(`/api/materials/${m.id}/files/${fileId}`).set(as(hoca));
    expect(del.status).toBe(204);
    expect(fs.existsSync(diskPath)).toBe(false);
  });

  test('desteklenmeyen tür/içerik 415, öğrenci yükleyemez 403', async () => {
    const m = await addMaterial();
    expect((await upload(hoca, m.id, EXE, 'virus.exe')).status).toBe(415);
    expect((await upload(hoca, m.id, EXE, 'sahte.pdf')).status).toBe(415);
    expect((await upload(ali, m.id)).status).toBe(403);
  });

  test('materyal silinince dosyaları diskten kaldırılır', async () => {
    const m = await addMaterial();
    const up = await upload(hoca, m.id);
    const { rows: [row] } = await pool.query('SELECT stored_name FROM material_files WHERE id = $1', [up.body.file.id]);
    const diskPath = getFileStore().pathOf('materials', row.stored_name);
    const del = await request(app).delete(`/api/materials/${m.id}`).set(as(hoca));
    expect(del.status).toBe(204);
    expect(fs.existsSync(diskPath)).toBe(false);
    expect((await request(app).get(`/api/materials/${m.id}`).set(as(hoca))).status).toBe(404);
  });
});
