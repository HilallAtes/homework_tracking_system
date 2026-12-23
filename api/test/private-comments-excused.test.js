// Ödeve özel yorumlar (/api/assignments/:id/private-comments) ve muaf tutma (/excusals/:studentId).
// Test verisi doğrudan SQL ile kurulur; her test kendi dersini oluşturur, seed'e dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { sendDeadlineReminders } = require('../src/notifications/cron');

const DOMAIN = '@private-comments-test.local';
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

let hoca; let hoca2; let ali; let veli; let dis; let courseId;

async function makeAssignment({ title = 'Ödev', published = true, dueInDays = 7, weight = 10 } = {}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, max_points, weight, missing_counts_as_zero, is_published)
     VALUES ($1, $2, now() + make_interval(secs => $3), 100, $4, TRUE, $5) RETURNING id`,
    [courseId, title, (dueInDays * DAY) / 1000, weight, published],
  );
  return row.id;
}

async function gradeReturned(assignmentId, student, points) {
  const { rows: [s] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id, version) VALUES ($1, $2, 1) RETURNING id',
    [assignmentId, student.id],
  );
  await pool.query(
    'INSERT INTO grades (submission_id, points, graded_by, returned_at) VALUES ($1, $2, $3, now())',
    [s.id, points, hoca.id],
  );
}

async function notificationsOf(user, kind) {
  const { rows } = await pool.query(
    'SELECT related_id, title FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY id',
    [user.id, kind],
  );
  return rows;
}

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  dis = await createUser('dis', 'student');
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('PC101', 'Özel yorum dersi', '2026 Güz', $1, 'PC101XXX') RETURNING id`,
    [hoca.id],
  );
  courseId = c.id;
  await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)', [courseId, ali.id, veli.id]);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('özel yorumlar', () => {
  const url = (id) => `/api/assignments/${id}/private-comments`;

  test('öğrenci teslim olmadan yazar; eğitmen ?studentId ile okur ve cevaplar; bildirim karşı tarafa gider', async () => {
    const a = await makeAssignment();
    const post = await request(app).post(url(a)).set(as(ali)).send({ body: '  Bir sorum var  ' });
    expect(post.status).toBe(201);
    expect(post.body.comment).toMatchObject({
      assignmentId: a, studentId: ali.id, body: 'Bir sorum var', author: { id: ali.id, role: 'student' },
    });
    expect(await notificationsOf(hoca, 'private_comment')).toEqual([
      { related_id: a, title: 'ali özel yorum yazdı: Ödev' },
    ]);

    const reply = await request(app).post(url(a)).query({ studentId: ali.id }).set(as(hoca)).send({ body: 'Buyurun' });
    expect(reply.status).toBe(201);
    expect(reply.body.comment.studentId).toBe(ali.id);
    expect(await notificationsOf(ali, 'private_comment')).toEqual([
      { related_id: a, title: 'Eğitmeninizden özel yorum: Ödev' },
    ]);

    const mine = await request(app).get(url(a)).set(as(ali));
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((c) => c.body)).toEqual(['Bir sorum var', 'Buyurun']);

    // Başka öğrencinin konuşması ayrıdır
    const ofVeli = await request(app).get(url(a)).set(as(veli));
    expect(ofVeli.body.items).toEqual([]);
    const hocaView = await request(app).get(url(a)).query({ studentId: ali.id }).set(as(hoca));
    expect(hocaView.body.items).toHaveLength(2);
  });

  test('özet: öğrenci başına sayı, son mesaj ve cevap bekleme durumu', async () => {
    const a = await makeAssignment();
    await request(app).post(url(a)).set(as(ali)).send({ body: 'Soru 1' });
    await request(app).post(url(a)).set(as(veli)).send({ body: 'Soru 2' });
    await request(app).post(url(a)).query({ studentId: veli.id }).set(as(hoca)).send({ body: 'Cevap' });

    const res = await request(app).get(`${url(a)}/summary`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      expect.objectContaining({ student: expect.objectContaining({ id: ali.id }), count: 1, awaitingReply: true }),
      expect.objectContaining({ student: expect.objectContaining({ id: veli.id }), count: 2, awaitingReply: false }),
    ]);
    expect(res.body.items[0].lastMessageAt).toMatch(/Z$/);

    expect((await request(app).get(`${url(a)}/summary`).set(as(ali))).status).toBe(403);
    expect((await request(app).get(`${url(a)}/summary`).set(as(hoca2))).status).toBe(403);
  });

  test('yetki ve doğrulama', async () => {
    const a = await makeAssignment();
    const draft = await makeAssignment({ published: false });
    // Taslak ödev öğrenciye 404; eğitmen taslağa yazamaz (409)
    expect((await request(app).get(url(draft)).set(as(ali))).status).toBe(404);
    expect((await request(app).post(url(draft)).set(as(ali)).send({ body: 'x' })).status).toBe(404);
    const hocaDraft = await request(app).post(url(draft)).query({ studentId: ali.id }).set(as(hoca)).send({ body: 'x' });
    expect(hocaDraft.status).toBe(409);
    // Kayıtsız öğrenci 403, başka eğitmen 403
    expect((await request(app).get(url(a)).set(as(dis))).status).toBe(403);
    expect((await request(app).get(url(a)).query({ studentId: ali.id }).set(as(hoca2))).status).toBe(403);
    // Eğitmen studentId vermeli; derse kayıtlı olmayan öğrenci 400
    expect((await request(app).get(url(a)).set(as(hoca))).status).toBe(400);
    expect((await request(app).get(url(a)).query({ studentId: dis.id }).set(as(hoca))).status).toBe(400);
    // Boş ve çok uzun yorum 400
    expect((await request(app).post(url(a)).set(as(ali)).send({ body: '   ' })).status).toBe(400);
    expect((await request(app).post(url(a)).set(as(ali)).send({ body: 'x'.repeat(2001) })).status).toBe(400);
    // Atanmamış öğrenci 404
    await pool.query('INSERT INTO assignment_assignees (assignment_id, student_id) VALUES ($1, $2)', [a, veli.id]);
    expect((await request(app).get(url(a)).set(as(ali))).status).toBe(404);
    expect((await request(app).get(url(a)).query({ studentId: ali.id }).set(as(hoca))).status).toBe(400);
    expect((await request(app).get('/api/assignments/999999999/private-comments').set(as(ali))).status).toBe(404);
  });
});

describe('muaf tutma', () => {
  const excuse = (a, s, body, user = hoca) => request(app).put(`/api/assignments/${a}/excusals/${s.id}`).set(as(user)).send(body);
  const unexcuse = (a, s, user = hoca) => request(app).delete(`/api/assignments/${a}/excusals/${s.id}`).set(as(user));

  test('muaf ödev ortalamaya girmez (eksik/0 sayılmaz); kaldırılınca yeniden sayılır', async () => {
    const a1 = await makeAssignment({ title: 'Ödev 1' });
    const a2 = await makeAssignment({ title: 'Ödev 2' });
    await gradeReturned(a1, ali, 80);
    // a2 teslim edilmedi → 0 sayılır: (80 + 0) / 2 = 40
    let avg = await request(app).get(`/api/courses/${courseId}/my-average`).set(as(ali));
    expect(avg.body.average).toBe(40);

    const put = await excuse(a2, ali, { reason: 'Sağlık raporu' });
    expect(put.status).toBe(201);
    expect(put.body.excusal).toMatchObject({ assignmentId: a2, studentId: ali.id, reason: 'Sağlık raporu' });
    expect((await excuse(a2, ali, {})).status).toBe(200);

    avg = await request(app).get(`/api/courses/${courseId}/my-average`).set(as(ali));
    expect(avg.body.average).toBe(80);
    const item = avg.body.items.find((i) => i.assignmentId === a2);
    expect(item).toMatchObject({ status: 'excused', excused: true, countsInAverage: false });

    // Öğrencinin ödev JSON'unda excused bayrağı; ödevi görmeye devam eder
    const detail = await request(app).get(`/api/assignments/${a2}`).set(as(ali));
    expect(detail.status).toBe(200);
    expect(detail.body.assignment.excused).toBe(true);
    const list = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(ali));
    expect(list.body.items.find((x) => x.id === a1).excused).toBe(false);

    // Eğitmen teslim listesinde excused
    const subs = await request(app).get(`/api/assignments/${a2}/submissions`).set(as(hoca));
    const aliRow = subs.body.items.find((i) => i.student.id === ali.id);
    expect(aliRow).toMatchObject({ excused: true, excusal: { reason: '' } });
    expect(subs.body.items.find((i) => i.student.id === veli.id)).toMatchObject({ excused: false, excusal: null });

    expect((await unexcuse(a2, ali)).status).toBe(204);
    expect((await unexcuse(a2, ali)).status).toBe(404);
    avg = await request(app).get(`/api/courses/${courseId}/my-average`).set(as(ali));
    expect(avg.body.average).toBe(40);
  });

  test('istatistik, eksik listesi, not çizelgesi, not istatistikleri ve takvim muafı ayrı tutar', async () => {
    const past = await makeAssignment({ title: 'Geçmiş', dueInDays: -1 });
    await gradeReturned(past, veli, 90);
    await excuse(past, ali, { reason: '' });

    const stats = await request(app).get(`/api/courses/${courseId}/stats`).set(as(hoca));
    const row = stats.body.assignments.find((x) => x.assignmentId === past);
    expect(row).toMatchObject({ assignedCount: 1, excusedCount: 1, missingCount: 0, submittedCount: 1 });
    expect(stats.body.missingSubmissions).toEqual([]);

    const csv = await request(app).get(`/api/courses/${courseId}/gradebook.csv`).set(as(hoca));
    const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines.find((l) => l.startsWith('ali;'))).toBe(`ali;ali${DOMAIN};Muaf;`);
    expect(lines.find((l) => l.startsWith('veli;'))).toBe(`veli;veli${DOMAIN};90;90`);

    const gs = await request(app).get(`/api/assignments/${past}/grade-stats`).set(as(hoca));
    expect(gs.body).toMatchObject({ studentCount: 1, submittedCount: 1, gradedCount: 1 });

    const cal = await request(app).get('/api/calendar').query({
      from: new Date(Date.now() - 5 * DAY).toISOString(), to: new Date(Date.now() + 5 * DAY).toISOString(),
    }).set(as(ali));
    expect(cal.body.items.find((e) => e.assignmentId === past).status).toBe('excused');
  });

  test('teslim hatırlatması muaf öğrenciye gitmez', async () => {
    const a = await makeAssignment({ dueInDays: 1 });
    await excuse(a, ali, {});
    await sendDeadlineReminders(new Date(Date.now() + 0.5 * DAY));
    expect(await notificationsOf(ali, 'deadline_reminder')).toEqual([]);
    expect((await notificationsOf(veli, 'deadline_reminder')).map((n) => n.related_id)).toEqual([a]);
  });

  test('yetki ve doğrulama', async () => {
    const a = await makeAssignment();
    expect((await excuse(a, ali, {}, ali)).status).toBe(403);
    expect((await excuse(a, ali, {}, hoca2)).status).toBe(403);
    expect((await unexcuse(a, ali, hoca2)).status).toBe(403);
    expect((await excuse(a, dis, {})).status).toBe(400);
    expect((await excuse(a, ali, { reason: 'x'.repeat(501) })).status).toBe(400);
    expect((await request(app).put(`/api/assignments/999999999/excusals/${ali.id}`).set(as(hoca)).send({})).status).toBe(404);
  });
});
