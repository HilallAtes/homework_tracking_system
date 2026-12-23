// Rozetler: otomatik sistem rozetleri (Erken Kuş, Zamanında, Tam Puan, Düzenli Katılım, Akran
// Destekçisi), tek seferlik verme ve bildirim, ders rozetleri (oluştur/düzenle/sil/ver/geri al),
// öğrencinin rozet sayfası ve yetkiler.
// Gerçek veritabanı gerekir. Her test kendi dersini/kullanıcılarını oluşturur; seed verisine dokunulmaz.
const fs = require('fs');
const os = require('os');
const path = require('path');

const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'badges-test-'));
process.env.STORAGE_DIR = STORAGE;

const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { evaluateCourseBadges, RULES } = require('../src/services/badges');
const { makePdf } = require('./helpers/makePdf');

const DOMAIN = '@badges-test.local';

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

// dueHours: şimdiden kaç saat sonra (negatif: geçmiş)
async function makeAssignment(course, { dueHours = 72, title = 'Ödev', maxPoints = 100 } = {}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, max_points, is_published)
     VALUES ($1, $2, now() + make_interval(hours => $3), $4, TRUE) RETURNING id`,
    [course, title, dueHours, maxPoints],
  );
  return row.id;
}

// submittedHoursAgo: teslimin kaç saat önce yapıldığı
async function makeSubmission(assignment, student, { submittedHoursAgo = 0, isLate = false } = {}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO submissions (assignment_id, student_id, version, is_late, submitted_at)
     VALUES ($1, $2, 1, $3, now() - make_interval(hours => $4)) RETURNING id`,
    [assignment, student.id, isLate, submittedHoursAgo],
  );
  return row.id;
}

async function earnedCodes(student, course) {
  const { rows } = await pool.query(
    `SELECT b.code FROM user_badges ub JOIN badges b ON b.id = ub.badge_id
      WHERE ub.student_id = $1 AND ub.course_id = $2 AND b.code IS NOT NULL ORDER BY b.code`,
    [student.id, course],
  );
  return rows.map((r) => r.code);
}

async function badgeNotifications(user) {
  const { rows } = await pool.query(
    "SELECT title, related_id FROM notifications WHERE user_id = $1 AND kind = 'badge_awarded' ORDER BY id",
    [user.id],
  );
  return rows.map((r) => ({ title: r.title, relatedId: r.related_id }));
}

let hoca; let hoca2; let ali; let veli; let dis; let admin; let courseId; let otherCourseId;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  dis = await createUser('dis', 'student'); // derse kayıtsız
  admin = await createUser('admin', 'admin');
  courseId = await createCourse(hoca, 'RZ101');
  otherCourseId = await createCourse(hoca2, 'RZ202');
  await enroll(courseId, ali);
  await enroll(courseId, veli);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  fs.rmSync(STORAGE, { recursive: true, force: true });
});

describe('sistem rozeti ölçütleri', () => {
  test('migration sistem rozetlerini tanımlar ve kurallarla eşleşir', async () => {
    const { rows } = await pool.query('SELECT code FROM badges WHERE course_id IS NULL ORDER BY id');
    expect(rows.map((r) => r.code).sort()).toEqual(Object.keys(RULES).sort());
  });

  test('Erken Kuş: 3 ödev 24 saatten önce teslim edilince bir kez verilir ve bildirim gider', async () => {
    for (let i = 0; i < 3; i += 1) {
      const a = await makeAssignment(courseId, { dueHours: 72 });
      await makeSubmission(a, ali);
    }
    // 2 ödev erken + 1 ödev son 24 saatte: veli kazanmaz
    for (let i = 0; i < 2; i += 1) {
      const a = await makeAssignment(courseId, { dueHours: 72 });
      await makeSubmission(a, veli);
    }
    const late = await makeAssignment(courseId, { dueHours: 10 });
    await makeSubmission(late, veli);

    const first = await evaluateCourseBadges(courseId);
    expect(first).toEqual(expect.arrayContaining([{ studentId: ali.id, code: 'early_bird' }]));
    expect(await earnedCodes(ali, courseId)).toContain('early_bird');
    expect(await earnedCodes(veli, courseId)).not.toContain('early_bird');

    // İkinci hesaplama bir şey vermez, ikinci bildirim gitmez
    expect(await evaluateCourseBadges(courseId)).toEqual([]);
    const notes = await badgeNotifications(ali);
    expect(notes.filter((n) => n.title === 'Yeni rozet: Erken Kuş (RZ101)')).toEqual([
      { title: 'Yeni rozet: Erken Kuş (RZ101)', relatedId: courseId },
    ]);
  });

  test('Zamanında: süresi dolan ödev eksik ya da geç ise verilmez; en az 3 zamanında teslim gerekir', async () => {
    const past = [];
    for (let i = 0; i < 3; i += 1) past.push(await makeAssignment(courseId, { dueHours: -5 }));
    for (const a of past) await makeSubmission(a, ali, { submittedHoursAgo: 6 + 20 });
    // veli: 2 zamanında + 1 geç
    await makeSubmission(past[0], veli, { submittedHoursAgo: 10 });
    await makeSubmission(past[1], veli, { submittedHoursAgo: 10 });
    await makeSubmission(past[2], veli, { isLate: true });

    await evaluateCourseBadges(courseId);
    expect(await earnedCodes(ali, courseId)).toContain('on_time');
    expect(await earnedCodes(veli, courseId)).not.toContain('on_time');
  });

  test('Zamanında: atanmamış ve muaf tutulan ödev sayılmaz', async () => {
    const a = [];
    for (let i = 0; i < 4; i += 1) a.push(await makeAssignment(courseId, { dueHours: -5 }));
    for (const id of a.slice(0, 3)) await makeSubmission(id, ali, { submittedHoursAgo: 8 });
    // 4. ödev teslim edilmedi ama ali muaf
    await pool.query('INSERT INTO assignment_excusals (assignment_id, student_id, excused_by) VALUES ($1, $2, $3)', [
      a[3], ali.id, hoca.id,
    ]);
    // Yalnızca veliye atanmış geçmiş ödev ali için sayılmaz
    const onlyVeli = await makeAssignment(courseId, { dueHours: -5 });
    await pool.query('INSERT INTO assignment_assignees (assignment_id, student_id) VALUES ($1, $2)', [onlyVeli, veli.id]);

    await evaluateCourseBadges(courseId, [ali.id]);
    expect(await earnedCodes(ali, courseId)).toContain('on_time');
  });

  test('Tam Puan: yalnızca geri verilen notla kazanılır (not geri verilince otomatik)', async () => {
    const a = await makeAssignment(courseId, { maxPoints: 50 });
    const sid = await makeSubmission(a, ali);
    const g = await request(app).put(`/api/submissions/${sid}/grade`).set(as(hoca)).send({ points: 50 });
    expect(g.status).toBe(201);
    // Taslak not: rozet yok
    await evaluateCourseBadges(courseId);
    expect(await earnedCodes(ali, courseId)).not.toContain('full_marks');

    const r = await request(app).post(`/api/submissions/${sid}/return`).set(as(hoca));
    expect(r.status).toBe(200);
    expect(await earnedCodes(ali, courseId)).toContain('full_marks');
    expect(await badgeNotifications(ali)).toContainEqual({ title: 'Yeni rozet: Tam Puan (RZ101)', relatedId: courseId });
  });

  test('Tam Puan: geç cezası düşünce tam puan sayılmaz', async () => {
    const a = await makeAssignment(courseId, { maxPoints: 10 });
    const sid = await makeSubmission(a, ali);
    await pool.query(
      `INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by, returned_at, returned_by)
       VALUES ($1, 10, 1, $2, now(), $2)`,
      [sid, hoca.id],
    );
    await evaluateCourseBadges(courseId);
    expect(await earnedCodes(ali, courseId)).not.toContain('full_marks');
  });

  test('Düzenli Katılım: yoklama işaretlenince ≥ 5 oturum ve %90 ile verilir', async () => {
    const sessions = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await request(app).post(`/api/courses/${courseId}/attendance/sessions`).set(as(hoca))
        .send({ startsAt: new Date(Date.now() - (i + 1) * 3600 * 1000).toISOString(), title: `D${i}` });
      expect(res.status).toBe(201);
      sessions.push(res.body.session.id);
    }
    for (const [i, sid] of sessions.entries()) {
      const res = await request(app).put(`/api/attendance/sessions/${sid}/records`).set(as(hoca)).send({
        records: [
          { studentId: ali.id, status: i === 0 ? 'late' : 'present' },
          { studentId: veli.id, status: i === 0 ? 'absent' : 'present' },
        ],
      });
      expect(res.status).toBe(200);
      // 5. oturumdan önce kimse kazanmaz
      if (i < 4) expect(await earnedCodes(ali, courseId)).not.toContain('regular_attendance');
    }
    expect(await earnedCodes(ali, courseId)).toContain('regular_attendance');
    // veli: 4/5 = %80
    expect(await earnedCodes(veli, courseId)).not.toContain('regular_attendance');
  });

  test('Akran Destekçisi: 3 değerlendirme gönderilince verilir', async () => {
    const a = await makeAssignment(courseId, { dueHours: -1 });
    await pool.query(
      "INSERT INTO peer_review_settings (assignment_id, review_due_at, distributed_at) VALUES ($1, now() + interval '3 days', now())",
      [a],
    );
    const others = [];
    for (let i = 0; i < 3; i += 1) {
      const s = await createUser(`akran${i}`, 'student');
      await enroll(courseId, s);
      others.push(await makeSubmission(a, s, { submittedHoursAgo: 2 }));
    }
    const prIds = [];
    for (const sub of others) {
      const { rows: [pr] } = await pool.query(
        'INSERT INTO peer_review_assignments (assignment_id, reviewer_id, submission_id) VALUES ($1, $2, $3) RETURNING id',
        [a, ali.id, sub],
      );
      prIds.push(pr.id);
    }
    for (const [i, id] of prIds.entries()) {
      const res = await request(app).put(`/api/peer-reviews/${id}`).set(as(ali)).send({ score: 4, comment: 'İyi' });
      expect(res.status).toBe(200);
      expect((await earnedCodes(ali, courseId)).includes('peer_helper')).toBe(i === 2);
    }
  });

  test('dosya teslimi sonrası rozetler hesaplanır (Erken Kuş)', async () => {
    const ids = [];
    for (let i = 0; i < 3; i += 1) ids.push(await makeAssignment(courseId, { dueHours: 72, title: `Ö${i}` }));
    for (const id of ids) {
      const res = await request(app).post(`/api/assignments/${id}/submissions`).set(as(ali))
        .attach('file', makePdf('rozet testi teslimi'), 'odev.pdf');
      expect(res.status).toBe(201);
    }
    expect(await earnedCodes(ali, courseId)).toContain('early_bird');
  });

  test('geri doldurma: eğitmen dersi yeniden hesaplatır; başkası yapamaz', async () => {
    for (let i = 0; i < 3; i += 1) await makeSubmission(await makeAssignment(courseId), veli);
    expect((await request(app).post(`/api/courses/${courseId}/badges/recompute`).set(as(hoca2))).status).toBe(403);
    expect((await request(app).post(`/api/courses/${courseId}/badges/recompute`).set(as(ali))).status).toBe(403);
    const res = await request(app).post(`/api/courses/${courseId}/badges/recompute`).set(as(hoca));
    expect(res.status).toBe(200);
    // 3 erken teslim: hem Erken Kuş hem Zamanında (süresi dolan eksik/geç ödev yok)
    expect(res.body.awarded).toEqual([
      { studentId: veli.id, code: 'early_bird' }, { studentId: veli.id, code: 'on_time' },
    ]);
    expect((await request(app).post(`/api/courses/${courseId}/badges/recompute`).set(as(hoca))).body.awarded).toEqual([]);
  });
});

describe('ders rozetleri', () => {
  const create = (user, body, course = courseId) => request(app).post(`/api/courses/${course}/badges`).set(as(user)).send(body);
  const award = (user, id, body) => request(app).post(`/api/badges/${id}/award`).set(as(user)).send(body);

  test('eğitmen oluşturur, düzenler, verir, geri alır ve siler', async () => {
    const c = await create(hoca, { name: ' Haftanın Yıldızı ', description: 'Derse katkı', icon: 'trophy', color: 'amber' });
    expect(c.status).toBe(201);
    expect(c.body.badge).toMatchObject({
      courseId, code: null, isSystem: false, name: 'Haftanın Yıldızı', icon: 'trophy', color: 'amber',
    });
    const id = c.body.badge.id;

    const p = await request(app).patch(`/api/badges/${id}`).set(as(hoca)).send({ color: 'rose' });
    expect(p.status).toBe(200);
    expect(p.body.badge).toMatchObject({ name: 'Haftanın Yıldızı', color: 'rose' });

    const a = await award(hoca, id, { studentIds: [ali.id, veli.id], note: 'Harika sunum' });
    expect(a.status).toBe(200);
    expect(a.body.awardedStudentIds).toEqual([ali.id, veli.id].sort((x, y) => x - y));
    expect(a.body.awards).toHaveLength(2);
    expect(a.body.awards[0]).toMatchObject({ note: 'Harika sunum', awardedBy: { id: hoca.id } });
    expect(await badgeNotifications(ali)).toEqual([{ title: 'Yeni rozet: Haftanın Yıldızı (RZ101)', relatedId: courseId }]);

    // Tekrar vermek bir şey değiştirmez, ikinci bildirim gitmez
    const again = await award(hoca, id, { studentIds: [ali.id] });
    expect(again.body).toMatchObject({ awardedStudentIds: [], alreadyAwardedStudentIds: [ali.id] });
    expect(await badgeNotifications(ali)).toHaveLength(1);

    expect((await request(app).delete(`/api/badges/${id}/award/${ali.id}`).set(as(hoca))).status).toBe(204);
    expect((await request(app).delete(`/api/badges/${id}/award/${ali.id}`).set(as(hoca))).status).toBe(404);

    const list = await request(app).get(`/api/courses/${courseId}/badges`).set(as(hoca));
    const mine = list.body.items.find((b) => b.id === id);
    expect(mine.awards.map((x) => x.student.id)).toEqual([veli.id]);

    expect((await request(app).delete(`/api/badges/${id}`).set(as(hoca))).status).toBe(204);
    const { rowCount } = await pool.query('SELECT 1 FROM user_badges WHERE badge_id = $1', [id]);
    expect(rowCount).toBe(0);
  });

  test('doğrulama: ad boş olamaz, simge/renk sabit listeden', async () => {
    expect((await create(hoca, { name: '  ' })).status).toBe(400);
    expect((await create(hoca, { name: 'X', icon: 'bomb' })).status).toBe(400);
    expect((await create(hoca, { name: 'X', color: 'black' })).status).toBe(400);
    const ok = await create(hoca, { name: 'X' });
    expect(ok.body.badge).toMatchObject({ icon: 'award', color: 'indigo', description: '' });
    expect((await request(app).patch(`/api/badges/${ok.body.badge.id}`).set(as(hoca)).send({})).status).toBe(400);
    expect((await award(hoca, ok.body.badge.id, { studentIds: [] })).status).toBe(400);
    const notEnrolled = await award(hoca, ok.body.badge.id, { studentIds: [ali.id, dis.id] });
    expect(notEnrolled.status).toBe(400);
    const { rowCount } = await pool.query('SELECT 1 FROM user_badges WHERE badge_id = $1', [ok.body.badge.id]);
    expect(rowCount).toBe(0);
  });

  test('yetkiler: başka eğitmen, öğrenci ve yönetici rozet oluşturamaz/veremez; sistem rozeti değişmez', async () => {
    expect((await create(hoca2, { name: 'X' })).status).toBe(403);
    expect((await create(ali, { name: 'X' })).status).toBe(403);
    expect((await create(admin, { name: 'X' })).status).toBe(403);
    const { body: { badge } } = await create(hoca, { name: 'X' });
    expect((await request(app).patch(`/api/badges/${badge.id}`).set(as(hoca2)).send({ name: 'Y' })).status).toBe(403);
    expect((await award(ali, badge.id, { studentIds: [ali.id] })).status).toBe(403);
    expect((await award(hoca2, badge.id, { studentIds: [ali.id] })).status).toBe(403);
    expect((await request(app).delete(`/api/badges/${badge.id}`).set(as(veli))).status).toBe(403);
    expect((await request(app).patch('/api/badges/999999999').set(as(hoca)).send({ name: 'Y' })).status).toBe(404);

    const { rows: [sys] } = await pool.query("SELECT id FROM badges WHERE code = 'early_bird'");
    const sysPatch = await request(app).patch(`/api/badges/${sys.id}`).set(as(hoca)).send({ name: 'Y' });
    expect(sysPatch.status).toBe(403);
    expect(sysPatch.body.error.code).toBe('SYSTEM_BADGE');
    expect((await award(hoca, sys.id, { studentIds: [ali.id] })).status).toBe(403);
    expect((await request(app).delete(`/api/badges/${sys.id}`).set(as(hoca))).status).toBe(403);
  });

  test('ders rozet listesi: eğitmen herkesi, öğrenci yalnız kendini görür; kayıtsız erişemez', async () => {
    const { body: { badge } } = await create(hoca, { name: 'Takım Oyuncusu', icon: 'handshake' });
    await award(hoca, badge.id, { studentIds: [ali.id, veli.id] });

    const inst = await request(app).get(`/api/courses/${courseId}/badges`).set(as(hoca));
    expect(inst.status).toBe(200);
    const sys = inst.body.items.filter((b) => b.isSystem);
    expect(sys.map((b) => b.code).sort()).toEqual(Object.keys(RULES).sort());
    expect(inst.body.items.find((b) => b.id === badge.id).awardCount).toBe(2);

    const stu = await request(app).get(`/api/courses/${courseId}/badges`).set(as(ali));
    expect(stu.status).toBe(200);
    const own = stu.body.items.find((b) => b.id === badge.id);
    expect(own.awards.map((x) => x.student.id)).toEqual([ali.id]);

    // Başka dersin rozeti bu listede yok
    await create(hoca2, { name: 'Başka' }, otherCourseId);
    expect(inst.body.items.some((b) => b.name === 'Başka')).toBe(false);

    expect((await request(app).get(`/api/courses/${courseId}/badges`).set(as(dis))).status).toBe(403);
    expect((await request(app).get(`/api/courses/${courseId}/badges`).set(as(hoca2))).status).toBe(403);
    expect((await request(app).get('/api/courses/999999999/badges').set(as(hoca))).status).toBe(404);
  });
});

describe('GET /api/badges/me', () => {
  test('kazanılan rozetler ve kilitli sistem rozetleri ilerlemeyle döner', async () => {
    // Geçmişte yapılmış 2 erken teslim (henüz rozet yok) + bir ders rozeti
    for (let i = 0; i < 2; i += 1) await makeSubmission(await makeAssignment(courseId), ali);
    const { body: { badge } } = await request(app).post(`/api/courses/${courseId}/badges`).set(as(hoca))
      .send({ name: 'Meraklı', icon: 'lightbulb', color: 'sky' });
    await request(app).post(`/api/badges/${badge.id}/award`).set(as(hoca)).send({ studentIds: [ali.id], note: 'Güzel soru' });

    const res = await request(app).get('/api/badges/me').set(as(ali));
    expect(res.status).toBe(200);
    expect(res.body.earned).toHaveLength(1);
    expect(res.body.earned[0]).toMatchObject({
      badge: { id: badge.id, name: 'Meraklı', isSystem: false },
      course: { id: courseId, code: 'RZ101' },
      note: 'Güzel soru',
      awardedBy: { id: hoca.id },
    });
    expect(res.body.locked).toHaveLength(Object.keys(RULES).length);
    const early = res.body.locked.find((l) => l.badge.code === 'early_bird');
    expect(early.progress).toMatchObject({ current: 2, target: 3, course: { id: courseId, code: 'RZ101' } });
    expect(early.progress.hint).toMatch(/2\/3/);

    // 3. erken teslim mevcut veride varsa sayfa açılışında kazanılır
    await makeSubmission(await makeAssignment(courseId), ali);
    const after = await request(app).get('/api/badges/me').set(as(ali));
    expect(after.body.earned.map((e) => e.badge.code)).toContain('early_bird');
    expect(after.body.locked.some((l) => l.badge.code === 'early_bird')).toBe(false);
  });

  test('yalnızca öğrenciler', async () => {
    expect((await request(app).get('/api/badges/me').set(as(hoca))).status).toBe(403);
    expect((await request(app).get('/api/badges/me').set(as(admin))).status).toBe(403);
    expect((await request(app).get('/api/badges/me')).status).toBe(401);
    const none = await request(app).get('/api/badges/me').set(as(dis));
    expect(none.status).toBe(200);
    expect(none.body.earned).toEqual([]);
    expect(none.body.locked.every((l) => l.progress === null)).toBe(true);
  });
});
