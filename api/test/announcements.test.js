// Ders duyuruları: oluşturma/listeleme/düzenleme/silme, yorumlar, yetki ve bildirim.
// Gerçek veritabanı gerekir. Her test kendi dersini/kullanıcılarını oluşturur; seed verisine dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');

const DOMAIN = '@announcements-test.local';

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

let hoca; let hoca2; let ali; let veli; let dis; let admin; let courseId;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  dis = await createUser('dis', 'student'); // derse kayıtsız
  admin = await createUser('admin', 'admin');
  courseId = await createCourse(hoca, 'DY101');
  await enroll(courseId, ali);
  await enroll(courseId, veli);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

async function post(over = {}) {
  const res = await request(app).post(`/api/courses/${courseId}/announcements`).set(as(hoca))
    .send({ title: 'Duyuru', body: 'Ders iptal.', ...over });
  expect(res.status).toBe(201);
  return res.body.announcement;
}

describe('POST /api/courses/:id/announcements', () => {
  test('eğitmen duyuru oluşturur, kayıtlı öğrencilere bildirim gider', async () => {
    const res = await request(app).post(`/api/courses/${courseId}/announcements`).set(as(hoca))
      .send({ title: '  Vize tarihi  ', body: 'Vize 12 Aralık.' });
    expect(res.status).toBe(201);
    expect(res.body.announcement).toMatchObject({
      courseId,
      title: 'Vize tarihi',
      body: 'Vize 12 Aralık.',
      isPinned: false,
      commentCount: 0,
      author: { id: hoca.id, fullName: 'hoca' },
    });
    expect(res.body.announcement.createdAt).toMatch(/Z$/);

    const { rows } = await pool.query(
      `SELECT user_id, title, related_id FROM notifications
       WHERE kind = 'announcement' AND user_id = ANY($1::int[]) ORDER BY user_id`,
      [[ali.id, veli.id, dis.id, hoca.id]],
    );
    expect(rows.map((r) => r.user_id)).toEqual([ali.id, veli.id].sort((a, b) => a - b));
    expect(rows[0]).toMatchObject({ title: 'Yeni duyuru (DY101): Vize tarihi', related_id: courseId });

    const list = await request(app).get('/api/notifications').set(as(ali));
    expect(list.body.items[0]).toMatchObject({ kind: 'announcement', relatedId: courseId });
  });

  test('öğrenci duyuru oluşturamaz (403)', async () => {
    const res = await request(app).post(`/api/courses/${courseId}/announcements`).set(as(ali))
      .send({ title: 'X', body: 'Y' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  test('başka dersin eğitmeni 403, olmayan ders 404, token yoksa 401', async () => {
    const other = await request(app).post(`/api/courses/${courseId}/announcements`).set(as(hoca2))
      .send({ title: 'X', body: 'Y' });
    expect(other.status).toBe(403);
    const missing = await request(app).post('/api/courses/999999999/announcements').set(as(hoca))
      .send({ title: 'X', body: 'Y' });
    expect(missing.status).toBe(404);
    const anon = await request(app).post(`/api/courses/${courseId}/announcements`).send({ title: 'X', body: 'Y' });
    expect(anon.status).toBe(401);
  });

  test.each([
    ['boş başlık', { title: '   ', body: 'Y' }, 'title'],
    ['uzun başlık', { title: 'a'.repeat(201), body: 'Y' }, 'title'],
    ['boş metin', { title: 'X', body: '' }, 'body'],
    ['uzun metin', { title: 'X', body: 'a'.repeat(10001) }, 'body'],
    ['isPinned boolean değil', { title: 'X', body: 'Y', isPinned: 'evet' }, 'isPinned'],
  ])('400 döner: %s', async (_, payload, path) => {
    const res = await request(app).post(`/api/courses/${courseId}/announcements`).set(as(hoca)).send(payload);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.path)).toContain(path);
  });
});

describe('GET /api/courses/:id/announcements', () => {
  test('sabitlenenler önce, sonra en yeni; eğitmen ve kayıtlı öğrenci görür', async () => {
    const a1 = await post({ title: 'Eski' });
    const pinned = await post({ title: 'Sabit', isPinned: true });
    const a3 = await post({ title: 'Yeni' });
    await pool.query("UPDATE announcements SET created_at = now() - interval '2 days' WHERE id = $1", [pinned.id]);
    await pool.query("UPDATE announcements SET created_at = now() - interval '1 day' WHERE id = $1", [a1.id]);

    for (const u of [hoca, ali]) {
      const res = await request(app).get(`/api/courses/${courseId}/announcements`).set(as(u));
      expect(res.status).toBe(200);
      expect(res.body.items.map((a) => a.id)).toEqual([pinned.id, a3.id, a1.id]);
    }
  });

  test('kayıtsız öğrenci, başka eğitmen ve admin 403; olmayan ders 404', async () => {
    await post();
    for (const u of [dis, hoca2, admin]) {
      const res = await request(app).get(`/api/courses/${courseId}/announcements`).set(as(u));
      expect(res.status).toBe(403);
    }
    const missing = await request(app).get('/api/courses/999999999/announcements').set(as(hoca));
    expect(missing.status).toBe(404);
  });
});

describe('PATCH / DELETE /api/announcements/:id', () => {
  test('eğitmen düzenler ve sabitler; sabitleme updatedAt değiştirmez', async () => {
    const a = await post();
    const pin = await request(app).patch(`/api/announcements/${a.id}`).set(as(hoca)).send({ isPinned: true });
    expect(pin.status).toBe(200);
    expect(pin.body.announcement).toMatchObject({ isPinned: true, title: 'Duyuru', updatedAt: a.updatedAt });

    const edit = await request(app).patch(`/api/announcements/${a.id}`).set(as(hoca)).send({ title: 'Güncel', body: 'Yeni metin' });
    expect(edit.status).toBe(200);
    expect(edit.body.announcement).toMatchObject({ title: 'Güncel', body: 'Yeni metin', isPinned: true });
  });

  test('öğrenci, kayıtsız öğrenci ve başka eğitmen düzenleyemez/silemez', async () => {
    const a = await post();
    for (const u of [ali, dis, hoca2]) {
      const p = await request(app).patch(`/api/announcements/${a.id}`).set(as(u)).send({ title: 'X' });
      expect(p.status).toBe(403);
      const d = await request(app).delete(`/api/announcements/${a.id}`).set(as(u));
      expect(d.status).toBe(403);
    }
  });

  test('eğitmen siler (yorumlarla birlikte); olmayan duyuru 404', async () => {
    const a = await post();
    await request(app).post(`/api/announcements/${a.id}/comments`).set(as(ali)).send({ body: 'Tamam' });
    const res = await request(app).delete(`/api/announcements/${a.id}`).set(as(hoca));
    expect(res.status).toBe(204);
    const { rowCount } = await pool.query('SELECT 1 FROM announcement_comments WHERE announcement_id = $1', [a.id]);
    expect(rowCount).toBe(0);
    const again = await request(app).delete(`/api/announcements/${a.id}`).set(as(hoca));
    expect(again.status).toBe(404);
  });

  test('geçersiz kimlik 400', async () => {
    const res = await request(app).patch('/api/announcements/abc').set(as(hoca)).send({ title: 'X' });
    expect(res.status).toBe(400);
  });
});

describe('Yorumlar', () => {
  test('kayıtlı öğrenci ve eğitmen yorum yazar ve okur; yorum sayısı listede görünür', async () => {
    const a = await post();
    const c1 = await request(app).post(`/api/announcements/${a.id}/comments`).set(as(ali)).send({ body: ' Soru var ' });
    expect(c1.status).toBe(201);
    expect(c1.body.comment).toMatchObject({
      announcementId: a.id,
      body: 'Soru var',
      author: { id: ali.id, fullName: 'ali', role: 'student' },
    });
    const c2 = await request(app).post(`/api/announcements/${a.id}/comments`).set(as(hoca)).send({ body: 'Cevap' });
    expect(c2.status).toBe(201);

    const list = await request(app).get(`/api/announcements/${a.id}/comments`).set(as(veli));
    expect(list.status).toBe(200);
    expect(list.body.items.map((c) => c.body)).toEqual(['Soru var', 'Cevap']);

    const anns = await request(app).get(`/api/courses/${courseId}/announcements`).set(as(ali));
    expect(anns.body.items[0].commentCount).toBe(2);
  });

  test('kayıtsız öğrenci yorum okuyamaz/yazamaz (403); boş yorum 400', async () => {
    const a = await post();
    const g = await request(app).get(`/api/announcements/${a.id}/comments`).set(as(dis));
    expect(g.status).toBe(403);
    const p = await request(app).post(`/api/announcements/${a.id}/comments`).set(as(dis)).send({ body: 'X' });
    expect(p.status).toBe(403);
    const empty = await request(app).post(`/api/announcements/${a.id}/comments`).set(as(ali)).send({ body: '  ' });
    expect(empty.status).toBe(400);
  });

  test('yazar kendi yorumunu siler, başkasınınkini silemez; eğitmen her yorumu siler', async () => {
    const a = await post();
    const mine = (await request(app).post(`/api/announcements/${a.id}/comments`).set(as(ali)).send({ body: 'A' })).body.comment;
    const other = (await request(app).post(`/api/announcements/${a.id}/comments`).set(as(veli)).send({ body: 'B' })).body.comment;

    const forbidden = await request(app).delete(`/api/announcements/${a.id}/comments/${other.id}`).set(as(ali));
    expect(forbidden.status).toBe(403);
    const own = await request(app).delete(`/api/announcements/${a.id}/comments/${mine.id}`).set(as(ali));
    expect(own.status).toBe(204);
    const byHoca = await request(app).delete(`/api/announcements/${a.id}/comments/${other.id}`).set(as(hoca));
    expect(byHoca.status).toBe(204);
    const gone = await request(app).delete(`/api/announcements/${a.id}/comments/${other.id}`).set(as(hoca));
    expect(gone.status).toBe(404);
  });

  test('yorum başka duyurunun yolundan silinemez (404)', async () => {
    const a = await post();
    const b = await post({ title: 'İkinci' });
    const c = (await request(app).post(`/api/announcements/${a.id}/comments`).set(as(ali)).send({ body: 'A' })).body.comment;
    const res = await request(app).delete(`/api/announcements/${b.id}/comments/${c.id}`).set(as(hoca));
    expect(res.status).toBe(404);
  });
});
