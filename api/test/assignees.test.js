// Ödevi seçili öğrencilere atama: assigneeIds, görünürlük, bildirim, hatırlatma ve raporlar.
// Gerçek veritabanı gerekir. Her test kendi dersini/kullanıcılarını oluşturur.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { sendDeadlineReminders } = require('../src/notifications/cron');
const { publishScheduledAssignments } = require('../src/services/publish');
const { getStudentAverage } = require('../src/services/average');

const DOMAIN = '@assignees-test.local';
const DAY = 24 * 3600 * 1000;
const future = (days = 7) => new Date(Date.now() + days * DAY).toISOString();

async function cleanup() {
  await pool.query(
    'DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)',
    [`%${DOMAIN}`],
  );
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
     VALUES ($1, 'Atama dersi', '2026 Güz', $2, $3) RETURNING id`,
    [code, instructor.id, `${code}XXXX`.slice(0, 8)],
  );
  return row.id;
}

const enroll = (course, student) => pool.query(
  'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)',
  [course, student.id],
);

const as = (u) => ({ Authorization: `Bearer ${u.token}` });

const notificationsOf = async (user, kind) => {
  const { rows } = await pool.query(
    'SELECT related_id FROM notifications WHERE user_id = $1 AND kind = $2',
    [user.id, kind],
  );
  return rows.map((r) => r.related_id);
};

let hoca; let ali; let veli; let ayse; let dis; let courseId;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  ayse = await createUser('ayse', 'student');
  dis = await createUser('dis', 'student'); // derse kayıtsız
  courseId = await createCourse(hoca, 'AS101');
  await enroll(courseId, ali);
  await enroll(courseId, veli);
  await enroll(courseId, ayse);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

async function createAssignment(over = {}) {
  const res = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca))
    .send({ title: 'Seçili ödev', dueAt: future(), ...over });
  expect(res.status).toBe(201);
  return res.body.assignment;
}

const publish = (id) => request(app).post(`/api/assignments/${id}/publish`).set(as(hoca));

describe('oluşturma ve güncelleme', () => {
  test('assigneeIds verilmezse tüm sınıfa atanır', async () => {
    const a = await createAssignment();
    expect(a.assigneeIds).toBeNull();
    expect(a.assignedTo).toEqual({ type: 'all', count: null });
  });

  test('seçili öğrencilere atanır; tekrarlar tekilleştirilir', async () => {
    const a = await createAssignment({ assigneeIds: [veli.id, ali.id, ali.id] });
    expect(a.assigneeIds).toEqual([ali.id, veli.id].sort((x, y) => x - y));
    expect(a.assignedTo).toEqual({ type: 'students', count: 2 });

    const list = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(hoca));
    expect(list.body.items[0].assignedTo.count).toBe(2);
    const one = await request(app).get(`/api/assignments/${a.id}`).set(as(hoca));
    expect(one.body.assignment.assigneeIds).toHaveLength(2);
  });

  test('derse kayıtlı olmayan öğrenci 400 verir ve ödev oluşmaz', async () => {
    const res = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca))
      .send({ title: 'Hatalı', dueAt: future(), assigneeIds: [ali.id, dis.id] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('assigneeIds');
    const { rowCount } = await pool.query('SELECT 1 FROM assignments WHERE course_id = $1', [courseId]);
    expect(rowCount).toBe(0);
  });

  test('eğitmen kimliği öğrenci yerine verilemez', async () => {
    const res = await request(app).post(`/api/courses/${courseId}/assignments`).set(as(hoca))
      .send({ title: 'Hatalı', dueAt: future(), assigneeIds: [hoca.id] });
    expect(res.status).toBe(400);
  });

  test('PATCH ile atama değişir; null ve [] tüm sınıfa döndürür', async () => {
    const a = await createAssignment();
    let res = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca)).send({ assigneeIds: [ayse.id] });
    expect(res.status).toBe(200);
    expect(res.body.assignment.assigneeIds).toEqual([ayse.id]);

    res = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca)).send({ assigneeIds: [] });
    expect(res.body.assignment.assigneeIds).toBeNull();

    await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca)).send({ assigneeIds: [ayse.id] });
    res = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca)).send({ assigneeIds: null, title: 'Yeni' });
    expect(res.body.assignment.assigneeIds).toBeNull();
    expect(res.body.assignment.title).toBe('Yeni');
  });

  test('PATCH geçersiz öğrenci verirse 400 ve hiçbir alan değişmez', async () => {
    const a = await createAssignment({ assigneeIds: [ali.id] });
    const res = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca))
      .send({ title: 'Değişmemeli', assigneeIds: [dis.id] });
    expect(res.status).toBe(400);
    const { rows: [row] } = await pool.query('SELECT title FROM assignments WHERE id = $1', [a.id]);
    expect(row.title).toBe('Seçili ödev');
    const one = await request(app).get(`/api/assignments/${a.id}`).set(as(hoca));
    expect(one.body.assignment.assigneeIds).toEqual([ali.id]);
  });

  test('aynı derse kopyalamada atama aktarılır', async () => {
    const a = await createAssignment({ assigneeIds: [veli.id] });
    const res = await request(app).post(`/api/assignments/${a.id}/duplicate`).set(as(hoca)).send({});
    expect(res.status).toBe(201);
    expect(res.body.assignment.assigneeIds).toEqual([veli.id]);
  });
});

describe('öğrenci görünürlüğü', () => {
  let a;
  beforeEach(async () => {
    a = await createAssignment({ assigneeIds: [ali.id] });
    expect((await publish(a.id)).status).toBe(200);
  });

  test('ders listesinde yalnızca atanan öğrenci görür; atama alanları öğrenciye gösterilmez', async () => {
    const aliList = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(ali));
    expect(aliList.body.items.map((x) => x.id)).toEqual([a.id]);
    expect(aliList.body.items[0]).not.toHaveProperty('assigneeIds');
    expect(aliList.body.items[0]).not.toHaveProperty('assignedTo');
    const veliList = await request(app).get(`/api/courses/${courseId}/assignments`).set(as(veli));
    expect(veliList.body.items).toEqual([]);
  });

  test('atanmamış öğrenci ödevi, rubriği ve teslim listesini göremez (404), teslim yükleyemez', async () => {
    expect((await request(app).get(`/api/assignments/${a.id}`).set(as(ali))).status).toBe(200);
    expect((await request(app).get(`/api/assignments/${a.id}`).set(as(veli))).status).toBe(404);
    expect((await request(app).get(`/api/assignments/${a.id}/rubric`).set(as(veli))).status).toBe(404);
    expect((await request(app).get(`/api/assignments/${a.id}/my-submissions`).set(as(veli))).status).toBe(404);
    const up = await request(app).post(`/api/assignments/${a.id}/submissions`).set(as(veli))
      .attach('file', Buffer.from('%PDF-1.4\n'), 'a.pdf');
    expect(up.status).toBe(404);
  });

  test('yayın bildirimi yalnızca atanan öğrenciye gider', async () => {
    expect(await notificationsOf(ali, 'assignment_published')).toEqual([a.id]);
    expect(await notificationsOf(veli, 'assignment_published')).toEqual([]);
  });

  test('yayındaki ödeve eklenen öğrenci bildirim alır, mevcut olanlar tekrar almaz', async () => {
    const res = await request(app).patch(`/api/assignments/${a.id}`).set(as(hoca))
      .send({ assigneeIds: [ali.id, veli.id] });
    expect(res.status).toBe(200);
    expect(await notificationsOf(veli, 'assignment_published')).toEqual([a.id]);
    expect(await notificationsOf(ali, 'assignment_published')).toEqual([a.id]);
    expect(await notificationsOf(ayse, 'assignment_published')).toEqual([]);
  });

  test('ek süre yalnızca atanan öğrenciye verilebilir', async () => {
    const res = await request(app).post(`/api/assignments/${a.id}/extensions`).set(as(hoca))
      .send({ studentId: veli.id, newDueAt: future(10) });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toMatch(/atanmamış/);
  });

  test('eğitmen teslim listesi yalnızca atanan öğrencileri içerir', async () => {
    const res = await request(app).get(`/api/assignments/${a.id}/submissions`).set(as(hoca));
    expect(res.body.items.map((i) => i.student.id)).toEqual([ali.id]);
    const stats = await request(app).get(`/api/assignments/${a.id}/grade-stats`).set(as(hoca));
    expect(stats.body.studentCount).toBe(1);
  });
});

describe('zamanlanmış yayın ve hatırlatmalar', () => {
  test('zamanlanmış yayın bildirimi yalnızca atananlara gider', async () => {
    const a = await createAssignment({ assigneeIds: [veli.id], scheduledPublishAt: future(1), dueAt: future(3) });
    const { published } = await publishScheduledAssignments(new Date(Date.now() + 2 * DAY));
    expect(published.map((r) => r.id)).toContain(a.id);
    expect(await notificationsOf(veli, 'assignment_published')).toEqual([a.id]);
    expect(await notificationsOf(ali, 'assignment_published')).toEqual([]);
  });

  test('teslim hatırlatması yalnızca atanan öğrencilere gider', async () => {
    const a = await createAssignment({ assigneeIds: [ayse.id], dueAt: future(1) });
    await publish(a.id);
    await sendDeadlineReminders(new Date(Date.now() + 0.5 * DAY));
    expect(await notificationsOf(ayse, 'deadline_reminder')).toEqual([a.id]);
    expect(await notificationsOf(ali, 'deadline_reminder')).toEqual([]);
  });
});

describe('ortalama ve raporlar', () => {
  test('atanmamış ödev ortalamada eksik/0 sayılmaz; ders istatistikleri atananlara göre', async () => {
    // Herkese açık ödev: ali 80 alır, veli ve ayşe teslim etmez
    const all = await createAssignment({ title: 'Herkese' });
    await publish(all.id);
    // Yalnızca ali'ye: ali 100 alır
    const only = await createAssignment({ title: 'Yalnızca Ali', assigneeIds: [ali.id] });
    await publish(only.id);
    const grade = async (assignmentId, student, points) => {
      const { rows: [s] } = await pool.query(
        'INSERT INTO submissions (assignment_id, student_id, is_late) VALUES ($1, $2, FALSE) RETURNING id',
        [assignmentId, student.id],
      );
      await pool.query(
        'INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by) VALUES ($1, $2, 0, $3)',
        [s.id, points, hoca.id],
      );
    };
    await grade(all.id, ali, 80);
    await grade(only.id, ali, 100);
    // veli'nin teslimi yok: yalnızca "Herkese" 0 sayılır ("Yalnızca Ali" sayılmaz)
    await grade(all.id, veli, 60);

    expect(await getStudentAverage(pool, courseId, ali.id)).toBe(90);
    expect(await getStudentAverage(pool, courseId, veli.id)).toBe(60);
    expect(await getStudentAverage(pool, courseId, ayse.id)).toBe(0);

    const my = await request(app).get(`/api/courses/${courseId}/my-average`).set(as(veli));
    expect(my.body.items.map((i) => i.assignmentId)).toEqual([all.id]);

    const stats = await request(app).get(`/api/courses/${courseId}/stats`).set(as(hoca));
    const onlyStats = stats.body.assignments.find((x) => x.assignmentId === only.id);
    expect(onlyStats).toMatchObject({ assignedCount: 1, submittedCount: 1, missingCount: 0, submissionRate: 1 });
    const allStats = stats.body.assignments.find((x) => x.assignmentId === all.id);
    expect(allStats).toMatchObject({ assignedCount: 3, missingCount: 1 });

    const csv = await request(app).get(`/api/courses/${courseId}/gradebook.csv`).set(as(hoca));
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Yalnızca Ali');
  });
});
