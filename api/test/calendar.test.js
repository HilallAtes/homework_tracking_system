// Takvim uçları: olay listesi, abonelik token'ı ve .ics akışı. Gerçek veritabanı gerekir.
// Her test kendi dersini/kullanıcılarını oluşturur; seed verisine dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { feedRateLimit } = require('../src/routes/calendar');
const { buildCalendar, escapeText, foldLine } = require('../src/services/ics');
const { hashToken } = require('../src/services/calendar');

const DOMAIN = '@calendar-test.local';
const DAY = 24 * 3600 * 1000;
const inDays = (d) => new Date(Date.now() + d * DAY);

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
     VALUES ($1, 'Takvim dersi', '2026 Güz', $2, $3) RETURNING id`,
    [code, instructor.id, `${code}XXXX`.slice(0, 8)],
  );
  return row.id;
}

const enroll = (course, student) => pool.query(
  'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)',
  [course, student.id],
);

async function makeAssignment(course, { title, dueAt, published = true, scheduledPublishAt = null }) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, is_published, published_at, scheduled_publish_at)
     VALUES ($1, $2, $3, $4, CASE WHEN $4 THEN now() END, $5) RETURNING id`,
    [course, title, dueAt, published, scheduledPublishAt],
  );
  return row.id;
}

async function submit(assignmentId, student, isLate = false) {
  await pool.query(
    `INSERT INTO submissions (assignment_id, student_id, version, is_late) VALUES ($1, $2, 1, $3)`,
    [assignmentId, student.id, isLate],
  );
}

const as = (u) => ({ Authorization: `Bearer ${u.token}` });
const range = { from: inDays(-30).toISOString(), to: inDays(60).toISOString() };

let hoca; let hoca2; let ali; let veli; let admin; let course; let course2;
let aPast; let aSoon; let aDraft; let aOther; let aSchedule;

beforeEach(async () => {
  await cleanup();
  feedRateLimit.reset();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  admin = await createUser('yonetici', 'admin');
  course = await createCourse(hoca, 'TK101');
  course2 = await createCourse(hoca2, 'TK202');
  await enroll(course, ali);
  await enroll(course, veli);

  aPast = await makeAssignment(course, { title: 'Geçmiş ödev', dueAt: inDays(-3) });
  aSoon = await makeAssignment(course, { title: 'Yakın, ödev; virgül', dueAt: inDays(5) });
  aDraft = await makeAssignment(course, { title: 'Taslak ödev', dueAt: inDays(10), published: false });
  aSchedule = await makeAssignment(course, {
    title: 'Zamanlı ödev', dueAt: inDays(20), published: false, scheduledPublishAt: inDays(7),
  });
  aOther = await makeAssignment(course2, { title: 'Başka dersin ödevi', dueAt: inDays(4) });
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('GET /api/calendar', () => {
  test('öğrenci: yalnızca kayıtlı derslerin yayındaki ödevleri, durum ve ek süre ile', async () => {
    await submit(aSoon, ali);
    await pool.query(
      'INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1, $2, $3)',
      [aPast, ali.id, inDays(2)],
    );
    const res = await request(app).get('/api/calendar').query(range).set(as(ali));
    expect(res.status).toBe(200);
    const ids = res.body.items.map((e) => e.assignmentId);
    expect(ids).toEqual(expect.arrayContaining([aPast, aSoon]));
    expect(ids).not.toContain(aDraft);
    expect(ids).not.toContain(aSchedule);
    expect(ids).not.toContain(aOther);

    const past = res.body.items.find((e) => e.assignmentId === aPast);
    expect(past.isExtended).toBe(true);
    expect(past.status).toBe('pending');
    expect(new Date(past.at).getTime()).toBeGreaterThan(Date.now());
    expect(past).toMatchObject({ type: 'due', courseCode: 'TK101', courseId: course });

    expect(res.body.items.find((e) => e.assignmentId === aSoon).status).toBe('submitted');
    // Sıralı: önce yakın tarih
    const ats = res.body.items.map((e) => e.at);
    expect([...ats].sort()).toEqual(ats);
  });

  test('öğrenci: yalnızca kendisine atanan ödevleri görür', async () => {
    await pool.query('INSERT INTO assignment_assignees (assignment_id, student_id) VALUES ($1, $2)', [aSoon, veli.id]);
    const ofAli = await request(app).get('/api/calendar').query(range).set(as(ali));
    expect(ofAli.body.items.map((e) => e.assignmentId)).not.toContain(aSoon);
    const ofVeli = await request(app).get('/api/calendar').query(range).set(as(veli));
    expect(ofVeli.body.items.map((e) => e.assignmentId)).toContain(aSoon);
  });

  test('öğrenci: ek süresi olmayan geçmiş ödev "overdue", geç teslim "late"', async () => {
    const r1 = await request(app).get('/api/calendar').query(range).set(as(veli));
    expect(r1.body.items.find((e) => e.assignmentId === aPast)).toMatchObject({ status: 'overdue', isExtended: false });
    await submit(aPast, veli, true);
    const r2 = await request(app).get('/api/calendar').query(range).set(as(veli));
    expect(r2.body.items.find((e) => e.assignmentId === aPast).status).toBe('late');
  });

  test('eğitmen: kendi derslerinin taslakları dahil, zamanlanmış yayın ayrı olay', async () => {
    await submit(aSoon, ali);
    const res = await request(app).get('/api/calendar').query(range).set(as(hoca));
    expect(res.status).toBe(200);
    const due = res.body.items.filter((e) => e.type === 'due').map((e) => e.assignmentId);
    expect(due).toEqual(expect.arrayContaining([aPast, aSoon, aDraft, aSchedule]));
    expect(due).not.toContain(aOther);
    expect(res.body.items.find((e) => e.assignmentId === aDraft && e.type === 'due').isPublished).toBe(false);
    const pub = res.body.items.find((e) => e.type === 'publish');
    expect(pub).toMatchObject({ id: `publish-${aSchedule}`, assignmentId: aSchedule });
    expect(res.body.items.find((e) => e.assignmentId === aSoon)).toMatchObject({ submittedCount: 1, studentCount: 2 });
  });

  test('aralık dışındaki ödevler gelmez', async () => {
    const res = await request(app).get('/api/calendar')
      .query({ from: inDays(1).toISOString(), to: inDays(6).toISOString() }).set(as(ali));
    expect(res.body.items.map((e) => e.assignmentId)).toEqual([aSoon]);
  });

  test('aralık parametresi verilmezse varsayılan aralık döner', async () => {
    const res = await request(app).get('/api/calendar').set(as(ali));
    expect(res.status).toBe(200);
    expect(new Date(res.body.to) > new Date(res.body.from)).toBe(true);
    expect(res.body.items.length).toBeGreaterThan(0);
  });

  test('geçersiz aralık 400, yetkisiz 401, admin 403', async () => {
    const bad = await request(app).get('/api/calendar')
      .query({ from: inDays(5).toISOString(), to: inDays(1).toISOString() }).set(as(ali));
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    const tooWide = await request(app).get('/api/calendar')
      .query({ from: inDays(-300).toISOString(), to: inDays(300).toISOString() }).set(as(ali));
    expect(tooWide.status).toBe(400);
    expect((await request(app).get('/api/calendar').query({ from: 'dün' }).set(as(ali))).status).toBe(400);
    expect((await request(app).get('/api/calendar')).status).toBe(401);
    expect((await request(app).get('/api/calendar').set(as(admin))).status).toBe(403);
  });
});

describe('abonelik token\'ı ve .ics akışı', () => {
  test('token oluşturulur, yalnızca özeti saklanır, akış Authorization olmadan çalışır', async () => {
    const before = await request(app).get('/api/calendar/feed-token').set(as(ali));
    expect(before.body).toEqual({ active: false, createdAt: null, lastUsedAt: null });

    const res = await request(app).post('/api/calendar/feed-token').set(as(ali));
    expect(res.status).toBe(201);
    const match = /^\/api\/calendar\/feed\/([0-9a-f]{64})\.ics$/.exec(res.body.path);
    expect(match).not.toBeNull();
    expect(res.body.url.endsWith(res.body.path)).toBe(true);
    const token = match[1];

    const { rows: [stored] } = await pool.query('SELECT token_hash FROM calendar_feed_tokens WHERE user_id = $1', [ali.id]);
    expect(stored.token_hash).toBe(hashToken(token));
    expect(stored.token_hash).not.toBe(token);

    const feed = await request(app).get(res.body.path);
    expect(feed.status).toBe(200);
    expect(feed.headers['content-type']).toMatch(/^text\/calendar/);
    expect(feed.text.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(feed.text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(feed.text).toContain(`UID:assignment-${aSoon}@odev-takip`);
    expect(feed.text).toContain('Yakın\\, ödev\\; virgül');
    expect(feed.text).not.toContain(`assignment-${aDraft}@`);
    expect(feed.text).not.toContain(`assignment-${aOther}@`);
    // Her satır en fazla 75 bayt
    for (const line of feed.text.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);

    const after = await request(app).get('/api/calendar/feed-token').set(as(ali));
    expect(after.body.active).toBe(true);
    expect(after.body.lastUsedAt).not.toBeNull();
  });

  test('yenileme eski bağlantıyı geçersiz kılar; silme bağlantıyı kapatır', async () => {
    const first = await request(app).post('/api/calendar/feed-token').set(as(hoca));
    const second = await request(app).post('/api/calendar/feed-token').set(as(hoca));
    expect(second.body.path).not.toBe(first.body.path);
    expect((await request(app).get(first.body.path)).status).toBe(404);
    const feed = await request(app).get(second.body.path);
    expect(feed.status).toBe(200);
    expect(feed.text).toContain('[Taslak] Teslim: Taslak ödev');
    expect(feed.text).toContain(`UID:publish-${aSchedule}@odev-takip`);

    expect((await request(app).delete('/api/calendar/feed-token').set(as(hoca))).status).toBe(204);
    expect((await request(app).get(second.body.path)).status).toBe(404);
  });

  test('geçersiz ya da bilinmeyen token 404; pasif kullanıcının akışı kapanır', async () => {
    expect((await request(app).get('/api/calendar/feed/abc.ics')).status).toBe(404);
    expect((await request(app).get(`/api/calendar/feed/${'0'.repeat(64)}.ics`)).status).toBe(404);
    const res = await request(app).post('/api/calendar/feed-token').set(as(veli));
    await pool.query('UPDATE users SET is_active = FALSE WHERE id = $1', [veli.id]);
    expect((await request(app).get(res.body.path)).status).toBe(404);
  });

  test('admin token alamaz', async () => {
    expect((await request(app).post('/api/calendar/feed-token').set(as(admin))).status).toBe(403);
  });

  test('akış hız sınırı 429 döner', async () => {
    const path = `/api/calendar/feed/${'1'.repeat(64)}.ics`;
    let last;
    for (let i = 0; i < 121; i += 1) last = await request(app).get(path).set('X-Real-IP', '10.9.9.9');
    expect(last.status).toBe(429);
    expect(last.headers['retry-after']).toBeDefined();
    // Başka istemci etkilenmez
    expect((await request(app).get(path).set('X-Real-IP', '10.9.9.8')).status).toBe(404);
  });

  test('GET /api/calendar/export.ics oturumla indirilir', async () => {
    const res = await request(app).get('/api/calendar/export.ics').set(as(ali));
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="odev-takvimi.ics"/);
    expect(res.text).toContain(`UID:assignment-${aPast}@odev-takip`);
    expect((await request(app).get('/api/calendar/export.ics')).status).toBe(401);
  });
});

describe('iCalendar yardımcıları', () => {
  test('escapeText RFC 5545 kaçışları', () => {
    expect(escapeText('a\\b;c,d\ne\r\nf')).toBe('a\\\\b\\;c\\,d\\ne\\nf');
  });

  test('foldLine çok baytlı karakterleri bölmeden 75 baytta katlar', () => {
    const line = `SUMMARY:${'ğüşİöç'.repeat(20)}`;
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(Buffer.byteLength(p)).toBeLessThanOrEqual(75);
    for (const p of parts.slice(1)) expect(p.startsWith(' ')).toBe(true);
    expect(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join('')).toBe(line);
  });

  test('buildCalendar UTC zaman ve DTSTAMP yazar', () => {
    const text = buildCalendar(
      [{ uid: 'x-1@odev-takip', start: new Date('2026-11-02T20:59:00.000Z'), summary: 'Ödev' }],
      { name: 'Takvim', now: new Date('2026-10-01T08:00:00.000Z') },
    );
    expect(text).toContain('DTSTART:20261102T205900Z\r\n');
    expect(text).toContain('DTSTAMP:20261001T080000Z\r\n');
    expect(text).toContain('VERSION:2.0\r\n');
  });
});
