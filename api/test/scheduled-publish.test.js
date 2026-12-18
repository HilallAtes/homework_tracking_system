// Zamanlanmış yayın: scheduledPublishAt kuralları, periyodik iş ve elle yayınla ortak bildirim.
// Gerçek veritabanı gerekir. Her test kendi dersini/kullanıcılarını oluşturur.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { publishScheduledAssignments } = require('../src/services/publish');
const { runScheduledPublish, startScheduledPublishCron } = require('../src/notifications/cron');

const DOMAIN = '@scheduled-publish-test.local';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const inMs = (ms) => new Date(Date.now() + ms).toISOString();

async function cleanup() {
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

const publishedNotifications = async (assignmentId) => (await pool.query(
  `SELECT user_id, title FROM notifications
    WHERE kind = 'assignment_published' AND related_id = $1 ORDER BY user_id`,
  [assignmentId],
)).rows;

// Doğrudan tabloya taslak ödev ekler (geçmiş yayın zamanı API'den verilemez)
async function insertDraft({ title = 'Zamanlı ödev', scheduledPublishAt, dueAt = inMs(7 * DAY) }) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, scheduled_publish_at)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [courseId, title, dueAt, scheduledPublishAt],
  );
  return row;
}

let hoca; let hoca2; let ali; let veli; let courseId;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  ({ rows: [{ id: courseId }] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('SCH101', 'Zamanlama dersi', '2026 Güz', $1, 'SCHTST01') RETURNING id`,
    [hoca.id],
  ));
  await pool.query(
    'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)',
    [courseId, ali.id, veli.id],
  );
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

const create = (over = {}) => request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca))
  .send({ title: 'Ödev', dueAt: inMs(7 * DAY), ...over });

describe('scheduledPublishAt — oluşturma ve düzenleme', () => {
  test('oluştururken yayın zamanı verilebilir; eğitmen görür', async () => {
    const at = inMs(2 * HOUR);
    const res = await create({ scheduledPublishAt: at });
    expect(res.status).toBe(201);
    expect(res.body.assignment).toMatchObject({ isPublished: false, scheduledPublishAt: at });

    const list = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(hoca));
    expect(list.body.items[0].scheduledPublishAt).toBe(at);
    const one = await request(app).get(`/api/assignments/${res.body.assignment.id}`).set(as(hoca));
    expect(one.body.assignment.scheduledPublishAt).toBe(at);
  });

  test('verilmezse null döner', async () => {
    const res = await create();
    expect(res.status).toBe(201);
    expect(res.body.assignment.scheduledPublishAt).toBeNull();
  });

  test.each([
    ['geçmiş zaman', () => ({ scheduledPublishAt: inMs(-HOUR) }), 'scheduledPublishAt'],
    ['teslim tarihinden sonra', () => ({ dueAt: inMs(DAY), scheduledPublishAt: inMs(2 * DAY) }), 'scheduledPublishAt'],
    ['teslim tarihine eşit', () => { const t = inMs(DAY); return { dueAt: t, scheduledPublishAt: t }; }, 'scheduledPublishAt'],
    ['geçersiz tarih', () => ({ scheduledPublishAt: 'yarın' }), 'scheduledPublishAt'],
  ])('%s → 400', async (_name, over, path) => {
    const res = await create(over());
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.path)).toContain(path);
  });

  test('PATCH ile verilir, değiştirilir ve null ile kaldırılır', async () => {
    const { body: { assignment } } = await create();
    const at = inMs(3 * HOUR);
    let res = await request(app).patch(`/api/assignments/${assignment.id}`).set(as(hoca))
      .send({ scheduledPublishAt: at });
    expect(res.status).toBe(200);
    expect(res.body.assignment.scheduledPublishAt).toBe(at);

    res = await request(app).patch(`/api/assignments/${assignment.id}`).set(as(hoca)).send({ scheduledPublishAt: null });
    expect(res.status).toBe(200);
    expect(res.body.assignment.scheduledPublishAt).toBeNull();
  });

  test('PATCH: yayın zamanı yeni teslim tarihiyle birlikte denetlenir', async () => {
    const { body: { assignment } } = await create({ dueAt: inMs(5 * DAY), scheduledPublishAt: inMs(3 * DAY) });
    // Teslim tarihi mevcut yayın zamanının önüne çekilemez
    let res = await request(app).patch(`/api/assignments/${assignment.id}`).set(as(hoca)).send({ dueAt: inMs(2 * DAY) });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('dueAt');
    // Aynı istekte yayın zamanı da öne alınırsa geçer
    res = await request(app).patch(`/api/assignments/${assignment.id}`).set(as(hoca))
      .send({ dueAt: inMs(2 * DAY), scheduledPublishAt: inMs(DAY) });
    expect(res.status).toBe(200);
    // Yayın zamanı kaldırılırken teslim tarihi serbestçe değişir
    res = await request(app).patch(`/api/assignments/${assignment.id}`).set(as(hoca))
      .send({ dueAt: inMs(HOUR), scheduledPublishAt: null });
    expect(res.status).toBe(200);
  });

  test('yayındaki ödeve yayın zamanı verilemez (409)', async () => {
    const { body: { assignment } } = await create();
    await request(app).post(`/api/assignments/${assignment.id}/publish`).set(as(hoca)).expect(200);
    const res = await request(app).patch(`/api/assignments/${assignment.id}`).set(as(hoca))
      .send({ scheduledPublishAt: inMs(HOUR) });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_PUBLISHED');
  });

  test('başka dersin eğitmeni ve öğrenci değiştiremez', async () => {
    const { body: { assignment } } = await create();
    for (const u of [hoca2, ali]) {
      const res = await request(app).patch(`/api/assignments/${assignment.id}`).set(as(u))
        .send({ scheduledPublishAt: inMs(HOUR) });
      expect(res.status).toBe(403);
    }
  });

  test('elle yayınlanınca yayın zamanı temizlenir', async () => {
    const { body: { assignment } } = await create({ scheduledPublishAt: inMs(2 * HOUR) });
    const res = await request(app).post(`/api/assignments/${assignment.id}/publish`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.assignment).toMatchObject({ isPublished: true, scheduledPublishAt: null });
  });

  test('öğrenci zamanlanmış taslağı görmez', async () => {
    const { body: { assignment } } = await create({ scheduledPublishAt: inMs(2 * HOUR) });
    const list = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(ali));
    expect(list.body.items).toEqual([]);
    const one = await request(app).get(`/api/assignments/${assignment.id}`).set(as(ali));
    expect(one.status).toBe(404);
  });

  test('veritabanı yayındaki ödevde yayın zamanını reddeder', async () => {
    await expect(pool.query(
      `INSERT INTO assignments (course_id, title, due_at, is_published, scheduled_publish_at)
       VALUES ($1, 'x', now() + interval '2 days', TRUE, now() + interval '1 day')`,
      [courseId],
    )).rejects.toMatchObject({ code: '23514', constraint: 'assignments_scheduled_publish_draft_check' });
  });
});

describe('publishScheduledAssignments — periyodik iş', () => {
  test('zamanı geçmiş taslağı yayınlar ve elle yayınla aynı bildirimi gönderir', async () => {
    const a = await insertDraft({ title: 'Ödev 3', scheduledPublishAt: inMs(-5 * 60 * 1000) });
    const { published, expired } = await publishScheduledAssignments();
    expect(published.map((r) => r.id)).toEqual([a.id]);
    expect(expired).toEqual([]);

    const { rows: [row] } = await pool.query('SELECT * FROM assignments WHERE id = $1', [a.id]);
    expect(row.is_published).toBe(true);
    expect(row.published_at).toBeInstanceOf(Date);
    expect(row.scheduled_publish_at).toBeNull();
    expect(await publishedNotifications(a.id)).toEqual([
      { user_id: ali.id, title: 'Yeni ödev: Ödev 3' },
      { user_id: veli.id, title: 'Yeni ödev: Ödev 3' },
    ]);

    // Öğrenci artık görür
    const list = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(ali));
    expect(list.body.items.map((i) => i.id)).toEqual([a.id]);
    expect(list.body.items[0]).not.toHaveProperty('scheduledPublishAt');
  });

  test('bildirim metni elle yayınla birebir aynıdır', async () => {
    const manual = await insertDraft({ title: 'Aynı başlık' });
    await request(app).post(`/api/assignments/${manual.id}/publish`).set(as(hoca)).expect(200);
    const scheduled = await insertDraft({ title: 'Aynı başlık', scheduledPublishAt: inMs(-60 * 1000) });
    await publishScheduledAssignments();
    expect(await publishedNotifications(scheduled.id)).toEqual(await publishedNotifications(manual.id));
  });

  test('zamanı gelmemiş, zamanlanmamış ve yayındaki ödevlere dokunmaz', async () => {
    const future = await insertDraft({ scheduledPublishAt: inMs(HOUR) });
    const plain = await insertDraft({ scheduledPublishAt: null });
    const { published } = await publishScheduledAssignments();
    expect(published.map((r) => r.id)).not.toEqual(expect.arrayContaining([future.id]));
    expect(published.map((r) => r.id)).not.toEqual(expect.arrayContaining([plain.id]));
    const { rows } = await pool.query(
      'SELECT id, is_published, scheduled_publish_at FROM assignments WHERE id = ANY($1::int[]) ORDER BY id',
      [[future.id, plain.id]],
    );
    expect(rows.map((r) => r.is_published)).toEqual([false, false]);
    expect(rows[0].scheduled_publish_at).not.toBeNull();
    expect(await publishedNotifications(future.id)).toEqual([]);
  });

  test('API ile zamanlanan ödev, verilen saat geldiğinde yayınlanır', async () => {
    const { body: { assignment } } = await create({ scheduledPublishAt: inMs(2 * HOUR) });
    expect((await publishScheduledAssignments(new Date(Date.now() + HOUR))).published).toEqual([]);
    const { published } = await publishScheduledAssignments(new Date(Date.now() + 3 * HOUR));
    expect(published.map((r) => r.id)).toContain(assignment.id);
    const one = await request(app).get(`/api/assignments/${assignment.id}`).set(as(hoca));
    expect(one.body.assignment).toMatchObject({ isPublished: true, scheduledPublishAt: null });
  });

  test('iki kez (ya da aynı anda) çalışınca ikinci bildirim üretmez', async () => {
    const a = await insertDraft({ scheduledPublishAt: inMs(-60 * 1000) });
    const [r1, r2] = await Promise.all([publishScheduledAssignments(), publishScheduledAssignments()]);
    const ids = [...r1.published, ...r2.published].map((r) => r.id).filter((id) => id === a.id);
    expect(ids).toEqual([a.id]);
    expect((await publishScheduledAssignments()).published.map((r) => r.id)).not.toContain(a.id);
    expect(await publishedNotifications(a.id)).toHaveLength(2);
  });

  test('iş yayınladıktan sonra elle yayın 409 döner', async () => {
    const a = await insertDraft({ scheduledPublishAt: inMs(-60 * 1000) });
    await publishScheduledAssignments();
    const res = await request(app).post(`/api/assignments/${a.id}/publish`).set(as(hoca));
    expect(res.status).toBe(409);
    expect(await publishedNotifications(a.id)).toHaveLength(2);
  });

  test('teslim tarihi geçmişse yayınlamaz, zamanlamayı temizler', async () => {
    const a = await insertDraft({ scheduledPublishAt: inMs(-2 * HOUR), dueAt: inMs(-HOUR) });
    const { published, expired } = await publishScheduledAssignments();
    expect(published.map((r) => r.id)).not.toContain(a.id);
    expect(expired).toContain(a.id);
    const { rows: [row] } = await pool.query('SELECT * FROM assignments WHERE id = $1', [a.id]);
    expect(row).toMatchObject({ is_published: false, scheduled_publish_at: null });
    expect(await publishedNotifications(a.id)).toEqual([]);
  });

  test('runScheduledPublish hata fırlatmaz ve sonucu döner', async () => {
    const a = await insertDraft({ scheduledPublishAt: inMs(-60 * 1000) });
    const { published } = await runScheduledPublish();
    expect(published.map((r) => r.id)).toContain(a.id);
  });

  test('startScheduledPublishCron dakikalık bir görev döner', async () => {
    const task = startScheduledPublishCron();
    try {
      const next = task.getNextRun();
      expect(next.getSeconds()).toBe(0);
      expect(next.getTime() - Date.now()).toBeLessThanOrEqual(60 * 1000);
    } finally {
      await task.destroy();
    }
  });
});
