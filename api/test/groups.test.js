// Grup ödevleri: grup yönetimi, grup adına teslim, not, bildirim, ortalama ve raporlar.
// Gerçek veritabanı gerekir. Her test kendi dersini/kullanıcılarını oluşturur.
const fs = require('fs');
const os = require('os');
const path = require('path');

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'groups-test-'));
process.env.STORAGE_DIR = STORAGE;

const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { splitIntoGroups } = require('../src/services/groups');
const { getCourseStats } = require('../src/services/reports');
const { getAssignmentGradeStats } = require('../src/services/gradeStats');
const { sendDeadlineReminders } = require('../src/notifications/cron');
const { makePdf } = require('./helpers/makePdf');

const DOMAIN = '@groups-test.local';
const DAY = 24 * 3600 * 1000;
const future = (days = 7) => new Date(Date.now() + days * DAY).toISOString();

const ESSAY = 'Veri yapıları dersinde bağlı listeler dizilere göre ekleme ve silme işlemlerinde daha esnektir '
  + 'çünkü elemanlar bellekte ardışık durmak zorunda değildir ve her düğüm bir sonrakini gösteren '
  + 'bir işaretçi taşır bu sayede listenin ortasına eleman eklemek sabit zamanda yapılabilir';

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

async function createUser(name, role = 'student') {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, 'h', $3) RETURNING id, email, full_name, role, is_active, created_at`,
    [`${name.toLowerCase()}${DOMAIN}`, name, role],
  );
  return { ...row, token: signToken(row).token };
}

const as = (u) => ({ Authorization: `Bearer ${u.token}` });
const api = {
  get: (u, url) => request(app).get(url).set(as(u)),
  post: (u, url, body) => request(app).post(url).set(as(u)).send(body),
  patch: (u, url, body) => request(app).patch(url).set(as(u)).send(body),
  put: (u, url, body) => request(app).put(url).set(as(u)).send(body),
  del: (u, url) => request(app).delete(url).set(as(u)),
};
const upload = (u, name = 'grup.pdf', id = assignmentId, buf = makePdf(ESSAY)) => request(app)
  .post(`/api/assignments/${id}/submissions`).set(as(u)).attach('file', buf, name);
const groupsUrl = (id = assignmentId) => `/api/assignments/${id}/groups`;

const notifs = async (user, kind) => {
  const { rows } = await pool.query(
    'SELECT related_id FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY id',
    [user.id, kind],
  );
  return rows.map((r) => r.related_id);
};

let hoca; let hoca2; let ali; let veli; let ayse; let can; let dis; let courseId; let assignmentId;

async function createAssignment(body = {}) {
  const res = await api.post(hoca, `/api/courses/${courseId}/assignments`, {
    title: 'Grup projesi', dueAt: future(), isGroup: true, allowedExtensions: ['pdf', 'txt'], ...body,
  });
  expect(res.status).toBe(201);
  const publish = await api.post(hoca, `/api/assignments/${res.body.assignment.id}/publish`);
  expect(publish.status).toBe(200);
  return res.body.assignment.id;
}

async function createGroup(name, members, id = assignmentId) {
  const res = await api.post(hoca, groupsUrl(id), { name, memberIds: members.map((m) => m.id) });
  expect(res.status).toBe(201);
  return res.body.group;
}

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('Ali');
  veli = await createUser('Veli');
  ayse = await createUser('Ayse');
  can = await createUser('Can');
  dis = await createUser('Dis'); // derse kayıtsız
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('GR101', 'Grup dersi', '2026 Güz', $1, 'GR101XXX') RETURNING id`,
    [hoca.id],
  );
  courseId = c.id;
  await pool.query(
    'INSERT INTO enrollments (course_id, student_id) SELECT $1, unnest($2::int[])',
    [courseId, [ali.id, veli.id, ayse.id, can.id]],
  );
  assignmentId = await createAssignment();
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  fs.rmSync(STORAGE, { recursive: true, force: true });
});

describe('ödev ve grup yönetimi', () => {
  test('isGroup oluşturmada kaydedilir, öğrenciye de döner; varsayılan false', async () => {
    const teacher = await api.get(hoca, `/api/assignments/${assignmentId}`);
    expect(teacher.body.assignment.isGroup).toBe(true);
    const student = await api.get(ali, `/api/assignments/${assignmentId}`);
    expect(student.body.assignment.isGroup).toBe(true);
    const plain = await api.post(hoca, `/api/courses/${courseId}/assignments`, { title: 'Bireysel', dueAt: future() });
    expect(plain.body.assignment.isGroup).toBe(false);
  });

  test('grup oluşturma, listeleme, güncelleme ve silme', async () => {
    const g = await createGroup('Kırmızı', [ali, veli]);
    expect(g).toMatchObject({ name: 'Kırmızı', submissionCount: 0 });
    expect(g.members.map((m) => m.id)).toEqual([ali.id, veli.id]);

    const list = await api.get(hoca, groupsUrl());
    expect(list.status).toBe(200);
    expect(list.body.isGroup).toBe(true);
    expect(list.body.groups).toHaveLength(1);
    expect(list.body.ungroupedStudents.map((s) => s.id)).toEqual([ayse.id, can.id]);

    const upd = await api.patch(hoca, `${groupsUrl()}/${g.id}`, { name: 'Mavi', memberIds: [ali.id, ayse.id] });
    expect(upd.status).toBe(200);
    expect(upd.body.group.name).toBe('Mavi');
    expect(upd.body.group.members.map((m) => m.id)).toEqual([ali.id, ayse.id]);

    expect((await api.del(hoca, `${groupsUrl()}/${g.id}`)).status).toBe(204);
    expect((await api.get(hoca, groupsUrl())).body.groups).toEqual([]);
    expect((await api.del(hoca, `${groupsUrl()}/${g.id}`)).status).toBe(404);
  });

  test('öğrenci ödevde yalnızca bir grupta olabilir; aynı ad iki kez kullanılamaz', async () => {
    await createGroup('A', [ali]);
    const dup = await api.post(hoca, groupsUrl(), { name: 'B', memberIds: [ali.id, veli.id] });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_IN_GROUP');
    expect(dup.body.error.message).toMatch(/Ali \(A\)/);
    // Transaction geri alındı: B grubu oluşmadı
    expect((await api.get(hoca, groupsUrl())).body.groups).toHaveLength(1);

    const sameName = await api.post(hoca, groupsUrl(), { name: 'A', memberIds: [] });
    expect(sameName.status).toBe(409);
    expect(sameName.body.error.code).toBe('GROUP_NAME_TAKEN');
  });

  test('derse kayıtsız ya da ödevin atanmadığı öğrenci gruba eklenemez', async () => {
    const res = await api.post(hoca, groupsUrl(), { name: 'X', memberIds: [dis.id] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');

    const only = await createAssignment({ assigneeIds: [ali.id] });
    const res2 = await api.post(hoca, groupsUrl(only), { name: 'Y', memberIds: [veli.id] });
    expect(res2.status).toBe(400);
  });

  test('bireysel ödevde grup oluşturulamaz; yetki kontrolleri', async () => {
    const plain = await createAssignment({ isGroup: false });
    const res = await api.post(hoca, groupsUrl(plain), { name: 'A' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_GROUP_ASSIGNMENT');

    expect((await api.get(hoca2, groupsUrl())).status).toBe(403);
    expect((await api.get(ali, groupsUrl())).status).toBe(403);
    expect((await api.post(ali, groupsUrl(), { name: 'A' })).status).toBe(403);
  });

  test('rastgele gruplar: grupsuz öğrenciler N kişilik gruplara dağıtılır', async () => {
    await createGroup('Grup 1', [ali]);
    const res = await api.post(hoca, `${groupsUrl()}/random`, { size: 2 });
    expect(res.status).toBe(201);
    expect(res.body.createdCount).toBe(2); // 3 grupsuz öğrenci → 2 + 1
    expect(res.body.ungroupedStudents).toEqual([]);
    const names = res.body.groups.map((g) => g.name).sort();
    expect(names).toEqual(['Grup 1', 'Grup 2', 'Grup 3']);
    const sizes = res.body.groups.filter((g) => g.name !== 'Grup 1').map((g) => g.members.length).sort();
    expect(sizes).toEqual([1, 2]);

    const again = await api.post(hoca, `${groupsUrl()}/random`, { size: 2 });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('NO_UNGROUPED_STUDENTS');

    const replaced = await api.post(hoca, `${groupsUrl()}/random`, { size: 2, replace: true });
    expect(replaced.status).toBe(201);
    expect(replaced.body.groups.map((g) => g.members.length)).toEqual([2, 2]);

    expect((await api.post(hoca, `${groupsUrl()}/random`, { size: 1 })).status).toBe(400);
  });

  test('splitIntoGroups: boyutlar en fazla 1 farklı, kimse dışarıda kalmaz', () => {
    const groups = splitIntoGroups([1, 2, 3, 4, 5, 6, 7], 3);
    expect(groups.map((g) => g.length)).toEqual([3, 2, 2]);
    expect(groups.flat().sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(splitIntoGroups([], 3)).toEqual([]);
  });

  test('öğrenci kendi grubunu görür (my-group)', async () => {
    const g = await createGroup('Kırmızı', [ali, veli]);
    const mine = await api.get(ali, `/api/assignments/${assignmentId}/my-group`);
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual({
      isGroup: true,
      group: { id: g.id, name: 'Kırmızı', members: [{ id: ali.id, fullName: 'Ali' }, { id: veli.id, fullName: 'Veli' }] },
    });
    const none = await api.get(ayse, `/api/assignments/${assignmentId}/my-group`);
    expect(none.body).toEqual({ isGroup: true, group: null });
    expect((await api.get(hoca, `/api/assignments/${assignmentId}/my-group`)).status).toBe(403);
  });
});

describe('grup teslimi', () => {
  test('grupsuz öğrenci teslim edemez (409 NO_GROUP)', async () => {
    const res = await upload(ayse);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NO_GROUP');
    expect(res.body.error.message).toMatch(/grup/);
  });

  test('her üye grup adına yükler; sürümler grup başına; tüm üyeler geçmişi ve dosyaları görür', async () => {
    const g = await createGroup('Kırmızı', [ali, veli]);
    await createGroup('Mavi', [ayse]);

    const r1 = await upload(ali, 'ilk.pdf');
    expect(r1.status).toBe(201);
    expect(r1.body.submission).toMatchObject({ version: 1, groupId: g.id });
    const r2 = await upload(veli, 'ikinci.pdf');
    expect(r2.body.submission).toMatchObject({ version: 2, groupId: g.id });
    // Başka grubun sürümleri ayrı sayılır
    expect((await upload(ayse)).body.submission.version).toBe(1);

    const mine = await api.get(ali, `/api/assignments/${assignmentId}/my-submissions`);
    expect(mine.body.items.map((i) => [i.version, i.submittedBy.fullName])).toEqual([[2, 'Veli'], [1, 'Ali']]);

    // Ali'nin durumu grubun teslimine göre
    const detail = await api.get(ali, `/api/assignments/${assignmentId}`);
    expect(detail.body.assignment.myStatus).toBe('submitted');

    // Dosya: grup üyesi indirebilir, başka grubun üyesi indiremez
    const fileId = r2.body.submission.file.id;
    expect((await api.get(ali, `/api/files/submissions/${fileId}`)).status).toBe(200);
    expect((await api.get(ayse, `/api/files/submissions/${fileId}`)).status).toBe(403);
  });

  test('eğitmen listesi grup başına bir satır döner; grupsuzlar ayrıca listelenir', async () => {
    const g = await createGroup('Kırmızı', [ali, veli]);
    await createGroup('Mavi', [ayse]);
    await upload(veli);

    const res = await api.get(hoca, `/api/assignments/${assignmentId}/submissions`);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    const [kirmizi, mavi] = res.body.items;
    expect(kirmizi).toMatchObject({ student: null, status: 'submitted', group: { id: g.id, name: 'Kırmızı' } });
    expect(kirmizi.group.members.map((m) => m.fullName)).toEqual(['Ali', 'Veli']);
    expect(kirmizi.latestSubmission.submittedBy.fullName).toBe('Veli');
    expect(mavi).toMatchObject({ status: 'missing', latestSubmission: null });
    expect(res.body.ungroupedStudents.map((s) => s.id)).toEqual([can.id]);

    const ungraded = await api.get(hoca, `/api/assignments/${assignmentId}/submissions?filter=ungraded`);
    expect(ungraded.body.items).toHaveLength(1);
  });

  test('ek süre grubun ortaktır: bir üyeye verilen ek süre tüm grup için geçerli', async () => {
    await createGroup('Kırmızı', [ali, veli]);
    await pool.query("UPDATE assignments SET due_at = now() - interval '1 hour' WHERE id = $1", [assignmentId]);
    expect((await upload(veli)).status).toBe(403);

    await pool.query(
      "INSERT INTO extensions (assignment_id, student_id, new_due_at) VALUES ($1, $2, now() + interval '1 day')",
      [assignmentId, ali.id],
    );
    const res = await upload(veli);
    expect(res.status).toBe(201);
    expect(res.body.submission.isLate).toBe(false);
    const detail = await api.get(veli, `/api/assignments/${assignmentId}`);
    expect(new Date(detail.body.assignment.effectiveDueAt).getTime()).toBeGreaterThan(Date.now());
    const list = await api.get(hoca, `/api/assignments/${assignmentId}/submissions`);
    expect(list.body.items[0].extension).not.toBeNull();
  });

  test('teslim alınmış grup silinemez; grup ayarı değiştirilemez', async () => {
    const g = await createGroup('Kırmızı', [ali]);
    await upload(ali);
    const del = await api.del(hoca, `${groupsUrl()}/${g.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('GROUP_HAS_SUBMISSIONS');
    const replace = await api.post(hoca, `${groupsUrl()}/random`, { size: 2, replace: true });
    expect(replace.status).toBe(409);
    const patch = await api.patch(hoca, `/api/assignments/${assignmentId}`, { isGroup: false });
    expect(patch.status).toBe(409);
    expect(patch.body.error.code).toBe('HAS_SUBMISSIONS');
  });

  test('grup ödevi kapatılınca gruplar silinir', async () => {
    await createGroup('Kırmızı', [ali]);
    const patch = await api.patch(hoca, `/api/assignments/${assignmentId}`, { isGroup: false });
    expect(patch.status).toBe(200);
    expect(patch.body.assignment.isGroup).toBe(false);
    expect((await api.get(hoca, groupsUrl())).body).toMatchObject({ isGroup: false, groups: [] });
  });
});

describe('grup notu', () => {
  let group; let sid;

  beforeEach(async () => {
    group = await createGroup('Kırmızı', [ali, veli]);
    await createGroup('Mavi', [ayse]);
    await upload(ali, 'v1.pdf');
    sid = (await upload(veli, 'v2.pdf')).body.submission.id;
  });

  test('tek not tüm üyelere sayılır; bildirim tüm üyelere gider', async () => {
    // Eski sürüm notlanamaz (son sürüm grubun son teslimidir)
    const { rows: [old] } = await pool.query('SELECT id FROM submissions WHERE group_id = $1 AND version = 1', [group.id]);
    expect((await api.put(hoca, `/api/submissions/${old.id}/grade`, { points: 50 })).status).toBe(409);

    const res = await api.put(hoca, `/api/submissions/${sid}/grade`, { points: 80, returnNow: true });
    expect(res.status).toBe(201);
    expect(await notifs(ali, 'grade_posted')).toEqual([sid]);
    expect(await notifs(veli, 'grade_posted')).toEqual([sid]);
    expect(await notifs(ayse, 'grade_posted')).toEqual([]);

    for (const s of [ali, veli]) {
      const avg = await api.get(s, `/api/courses/${courseId}/my-average`);
      expect(avg.body.average).toBe(80);
      expect(avg.body.items[0].grade.finalPoints).toBe(80);
      const mine = await api.get(s, `/api/assignments/${assignmentId}/my-submissions`);
      expect(mine.body.items[0].grade.points).toBe(80);
      // Geri bildirime her üye erişir
      const fb = await api.post(s, `/api/grades/${res.body.grade.id}/feedback`, { body: `${s.full_name} soruyor` });
      expect(fb.status).toBe(201);
    }
    expect((await api.get(ayse, `/api/grades/${res.body.grade.id}/feedback`)).status).toBe(403);

    const stats = await getAssignmentGradeStats(pool, { id: assignmentId, course_id: courseId, max_points: 100 });
    expect(stats).toMatchObject({ studentCount: 4, submittedCount: 2, gradedCount: 2 });

    const csv = await api.get(hoca, `/api/courses/${courseId}/gradebook.csv`);
    expect(csv.status).toBe(200);
    const lines = csv.text.split('\r\n');
    expect(lines.find((l) => l.startsWith('Ali;'))).toMatch(/;80;80$/);
    expect(lines.find((l) => l.startsWith('Veli;'))).toMatch(/;80;80$/);
  });

  test('toplu geri verme grubun tüm üyelerine bildirim gönderir', async () => {
    await api.put(hoca, `/api/submissions/${sid}/grade`, { points: 70 });
    expect(await notifs(ali, 'grade_posted')).toEqual([]);
    const res = await api.post(hoca, `/api/assignments/${assignmentId}/return-grades`, {});
    expect(res.body).toEqual({ returnedCount: 1, submissionIds: [sid] });
    expect(await notifs(ali, 'grade_posted')).toEqual([sid]);
    expect(await notifs(veli, 'grade_posted')).toEqual([sid]);
  });

  test('tekli geri verme de tüm üyelere bildirim gönderir', async () => {
    await api.put(hoca, `/api/submissions/${sid}/grade`, { points: 70 });
    expect((await api.post(hoca, `/api/submissions/${sid}/return`)).status).toBe(200);
    expect(await notifs(veli, 'grade_posted')).toEqual([sid]);
    expect(await notifs(ali, 'grade_posted')).toEqual([sid]);
  });

  test('raporlar: teslim eden grubun üyeleri teslim etmiş sayılır', async () => {
    const stats = await getCourseStats(pool, courseId, new Date(Date.now() + 30 * DAY));
    const a = stats.assignments.find((x) => x.assignmentId === assignmentId);
    expect(a).toMatchObject({ assignedCount: 4, submittedCount: 2, missingCount: 2 });
    const missing = stats.missingSubmissions.find((m) => m.assignmentId === assignmentId);
    expect(missing.students.map((s) => s.id).sort()).toEqual([ayse.id, can.id].sort());
  });

  test('hatırlatma: grubu teslim etmiş öğrenciye gitmez', async () => {
    await pool.query("UPDATE assignments SET due_at = now() + interval '2 hours' WHERE id = $1", [assignmentId]);
    await sendDeadlineReminders();
    expect(await notifs(ali, 'deadline_reminder')).toEqual([]);
    expect(await notifs(veli, 'deadline_reminder')).toEqual([]);
    expect(await notifs(ayse, 'deadline_reminder')).toEqual([assignmentId]);
  });
});

describe('benzerlik', () => {
  test('grup ödevinde gruplar karşılaştırılır', async () => {
    await createGroup('Kırmızı', [ali, veli]);
    await createGroup('Mavi', [ayse, can]);
    await upload(ali, 'a.txt', assignmentId, Buffer.from(ESSAY));
    await upload(can, 'b.txt', assignmentId, Buffer.from(ESSAY));

    const res = await api.get(hoca, `/api/assignments/${assignmentId}/similarity`);
    expect(res.status).toBe(200);
    expect(res.body.submissionCount).toBe(2);
    expect(res.body.pairs).toHaveLength(1);
    const [x, y] = res.body.pairs[0].students;
    expect([x.group.name, y.group.name].sort()).toEqual(['Kırmızı', 'Mavi']);
    expect([x.student.fullName, y.student.fullName].sort()).toEqual(['Ali', 'Can']);
    expect(x.group.memberNames.length).toBe(2);
  });
});
