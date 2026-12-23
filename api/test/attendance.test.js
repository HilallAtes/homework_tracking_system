// Yoklama: oturum CRUD, toplu işaretleme, kodla yoklama (süre, büyük/küçük harf, deneme sınırı),
// öğrencinin kendi geçmişi ve katılım oranı, CSV raporu ve yetkiler.
// Gerçek veritabanı gerekir. Her test kendi dersini/kullanıcılarını oluşturur; seed verisine dokunulmaz.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { attendanceRate } = require('../src/services/attendance');

const DOMAIN = '@attendance-test.local';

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
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();

let hoca; let hoca2; let ali; let veli; let dis; let admin; let courseId; let otherCourseId;

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  ali = await createUser('ali', 'student');
  veli = await createUser('veli', 'student');
  dis = await createUser('dis', 'student'); // derse kayıtsız
  admin = await createUser('admin', 'admin');
  courseId = await createCourse(hoca, 'YK101');
  otherCourseId = await createCourse(hoca2, 'YK202');
  await enroll(courseId, ali);
  await enroll(courseId, veli);
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

async function addSession(over = {}, course = courseId, user = hoca) {
  const res = await request(app).post(`/api/courses/${course}/attendance/sessions`).set(as(user))
    .send({ startsAt: hoursAgo(1), title: '3. Hafta Ders', ...over });
  expect(res.status).toBe(201);
  return res.body.session;
}

const mark = (sessionId, records, user = hoca) => request(app)
  .put(`/api/attendance/sessions/${sessionId}/records`).set(as(user)).send({ records });

const checkIn = (code, user = ali, course = courseId) => request(app)
  .post(`/api/courses/${course}/attendance/check-in`).set(as(user)).send({ code });

const openCheckin = async (sessionId, body = {}) => {
  const res = await request(app).post(`/api/attendance/sessions/${sessionId}/open-checkin`).set(as(hoca)).send(body);
  expect(res.status).toBe(200);
  return res.body;
};

describe('attendanceRate', () => {
  test('(Var + Geç) / (oturum − İzinli); payda 0 ise null', () => {
    expect(attendanceRate({ present: 2, late: 1, absent: 1, excused: 1 })).toBe(75);
    expect(attendanceRate({ present: 1, late: 0, absent: 2, excused: 0 })).toBe(33.33);
    expect(attendanceRate({ present: 0, late: 0, absent: 0, excused: 2 })).toBeNull();
  });
});

describe('Oturumlar', () => {
  test('eğitmen oluşturur, listeler, günceller ve siler; ayrıntıda tüm kayıtlı öğrenciler gelir', async () => {
    const s = await addSession();
    expect(s).toMatchObject({ courseId, title: '3. Hafta Ders', checkinOpen: false, checkinExpiresAt: null });
    expect(s.records.map((r) => r.student.fullName)).toEqual(['ali', 'veli']);
    expect(s.records.every((r) => r.status === null)).toBe(true);

    await mark(s.id, [{ studentId: ali.id, status: 'present' }]);
    const list = await request(app).get(`/api/courses/${courseId}/attendance/sessions`).set(as(hoca));
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].counts).toEqual({ present: 1, late: 0, absent: 0, excused: 0, unmarked: 1 });
    expect(list.body.items[0].studentCount).toBe(2);

    const upd = await request(app).patch(`/api/attendance/sessions/${s.id}`).set(as(hoca)).send({ title: 'Lab' });
    expect(upd.status).toBe(200);
    expect(upd.body.session.title).toBe('Lab');

    const del = await request(app).delete(`/api/attendance/sessions/${s.id}`).set(as(hoca));
    expect(del.status).toBe(204);
    const get = await request(app).get(`/api/attendance/sessions/${s.id}`).set(as(hoca));
    expect(get.status).toBe(404);
    const { rows } = await pool.query('SELECT 1 FROM attendance_records WHERE session_id = $1', [s.id]);
    expect(rows).toHaveLength(0);
  });

  test('doğrulama: geçersiz tarih ve boş PATCH 400', async () => {
    const bad = await request(app).post(`/api/courses/${courseId}/attendance/sessions`).set(as(hoca))
      .send({ startsAt: 'dün' });
    expect(bad.status).toBe(400);
    const s = await addSession();
    const empty = await request(app).patch(`/api/attendance/sessions/${s.id}`).set(as(hoca)).send({});
    expect(empty.status).toBe(400);
  });

  test('yetki: başka eğitmen, öğrenci ve admin oturumlara erişemez', async () => {
    const s = await addSession();
    for (const u of [hoca2, ali, admin]) {
      expect((await request(app).get(`/api/courses/${courseId}/attendance/sessions`).set(as(u))).status).toBe(403);
      expect((await request(app).get(`/api/attendance/sessions/${s.id}`).set(as(u))).status).toBe(403);
      expect((await mark(s.id, [{ studentId: ali.id, status: 'present' }], u)).status).toBe(403);
      expect((await request(app).post(`/api/attendance/sessions/${s.id}/open-checkin`).set(as(u)).send({})).status)
        .toBe(403);
      expect((await request(app).delete(`/api/attendance/sessions/${s.id}`).set(as(u))).status).toBe(403);
    }
    expect((await request(app).post(`/api/courses/${otherCourseId}/attendance/sessions`).set(as(hoca))
      .send({ startsAt: hoursAgo(1) })).status).toBe(403);
    expect((await request(app).get(`/api/courses/${courseId}/attendance/sessions`)).status).toBe(401);
  });
});

describe('Toplu işaretleme', () => {
  test('kayıt ekler ve günceller (upsert), not saklanır', async () => {
    const s = await addSession();
    let res = await mark(s.id, [
      { studentId: ali.id, status: 'late', note: '10 dk geç' },
      { studentId: veli.id, status: 'absent' },
    ]);
    expect(res.status).toBe(200);
    const byName = (body) => Object.fromEntries(body.session.records.map((r) => [r.student.fullName, r]));
    expect(byName(res.body).ali).toMatchObject({ status: 'late', note: '10 dk geç', selfCheckin: false });
    expect(byName(res.body).veli.status).toBe('absent');

    res = await mark(s.id, [{ studentId: veli.id, status: 'excused', note: 'Rapor' }]);
    expect(byName(res.body).veli).toMatchObject({ status: 'excused', note: 'Rapor' });
    expect(byName(res.body).ali.status).toBe('late');
  });

  test('kayıtsız öğrenci, geçersiz durum ve tekrar eden öğrenci 400', async () => {
    const s = await addSession();
    expect((await mark(s.id, [{ studentId: dis.id, status: 'present' }])).status).toBe(400);
    expect((await mark(s.id, [{ studentId: ali.id, status: 'here' }])).status).toBe(400);
    expect((await mark(s.id, [{ studentId: ali.id, status: 'present' }, { studentId: ali.id, status: 'late' }])).status)
      .toBe(400);
    expect((await mark(s.id, [])).status).toBe(400);
  });
});

describe('Kodla yoklama', () => {
  test('kod bir kez döner, saklanan özet düz kod değildir; doğru kod (küçük harf) Var işaretler', async () => {
    const s = await addSession();
    const { code, expiresAt, session } = await openCheckin(s.id);
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(session.checkinOpen).toBe(true);
    const mins = (new Date(expiresAt) - Date.now()) / 60000;
    expect(mins).toBeGreaterThan(9);
    expect(mins).toBeLessThanOrEqual(10.1);
    const { rows: [row] } = await pool.query('SELECT checkin_code_hash FROM attendance_sessions WHERE id = $1', [s.id]);
    expect(row.checkin_code_hash).not.toContain(code);

    const detail = await request(app).get(`/api/attendance/sessions/${s.id}`).set(as(hoca));
    expect(JSON.stringify(detail.body)).not.toContain(code);

    const res = await checkIn(` ${code.toLowerCase()} `);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'present', session: { id: s.id } });
    const after = await request(app).get(`/api/attendance/sessions/${s.id}`).set(as(hoca));
    const aliRec = after.body.session.records.find((r) => r.student.id === ali.id);
    expect(aliRec).toMatchObject({ status: 'present', selfCheckin: true });
  });

  test('eğitmenin verdiği Geç/İzinli korunur, Yok ise Var olur', async () => {
    const s = await addSession();
    await mark(s.id, [{ studentId: ali.id, status: 'excused' }, { studentId: veli.id, status: 'absent' }]);
    const { code } = await openCheckin(s.id);
    expect((await checkIn(code, ali)).body.status).toBe('excused');
    expect((await checkIn(code, veli)).body.status).toBe('present');
  });

  test('süre dolunca, kapatılınca ya da hiç açılmadıysa 409', async () => {
    const s = await addSession();
    expect((await checkIn('ABCDEF')).status).toBe(409);
    const { code } = await openCheckin(s.id, { minutes: 5 });
    await pool.query("UPDATE attendance_sessions SET checkin_expires_at = now() - interval '1 second' WHERE id = $1", [s.id]);
    const expired = await checkIn(code);
    expect(expired.status).toBe(409);
    expect(expired.body.error.code).toBe('CHECKIN_CLOSED');

    const { code: code2 } = await openCheckin(s.id);
    const closed = await request(app).patch(`/api/attendance/sessions/${s.id}`).set(as(hoca)).send({ closeCheckin: true });
    expect(closed.body.session.checkinOpen).toBe(false);
    expect((await checkIn(code2)).status).toBe(409);
  });

  test('5 yanlış denemeden sonra doğru kod da 429; yeni kod sayacı sıfırlar; diğer öğrenci etkilenmez', async () => {
    const s = await addSession();
    const { code } = await openCheckin(s.id);
    const wrong = code === 'ZZZZZZ' ? 'YYYYYY' : 'ZZZZZZ';
    for (let i = 0; i < 5; i += 1) {
      const r = await checkIn(wrong);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('INVALID_CODE');
    }
    const locked = await checkIn(code);
    expect(locked.status).toBe(429);
    expect((await checkIn(code, veli)).status).toBe(200);

    const { code: fresh } = await openCheckin(s.id);
    expect((await checkIn(fresh)).status).toBe(200);
  });

  test('kayıtsız öğrenci ve eğitmen kodla yoklama veremez', async () => {
    const s = await addSession();
    const { code } = await openCheckin(s.id);
    expect((await checkIn(code, dis)).status).toBe(403);
    expect((await checkIn(code, hoca)).status).toBe(403);
  });
});

describe('Öğrencinin yoklaması ve rapor', () => {
  test('/me: kendi kayıtları ve oran; işaretlenmemiş başlamış oturum Yok, ileri tarihli sayılmaz', async () => {
    const s1 = await addSession({ startsAt: hoursAgo(72), title: '1. Hafta' });
    const s2 = await addSession({ startsAt: hoursAgo(48), title: '2. Hafta' });
    const s3 = await addSession({ startsAt: hoursAgo(24), title: '3. Hafta' });
    await addSession({ startsAt: hoursAgo(1), title: '4. Hafta' }); // işaretlenmedi → Yok
    await addSession({ startsAt: hoursAgo(-24), title: 'Gelecek' }); // sayılmaz
    await mark(s1.id, [{ studentId: ali.id, status: 'present' }, { studentId: veli.id, status: 'absent' }]);
    await mark(s2.id, [{ studentId: ali.id, status: 'late' }]);
    await mark(s3.id, [{ studentId: ali.id, status: 'excused', note: 'Rapor' }]);

    const me = await request(app).get(`/api/courses/${courseId}/attendance/me`).set(as(ali));
    expect(me.status).toBe(200);
    expect(me.body.summary).toEqual({ present: 1, late: 1, absent: 1, excused: 1, unmarked: 1, rate: 66.67 });
    expect(me.body.items).toHaveLength(5);
    expect(me.body.items[0].session.title).toBe('Gelecek');
    expect(me.body.items.find((i) => i.session.id === s3.id)).toMatchObject({ status: 'excused', note: 'Rapor' });
    expect(me.body.checkinOpen).toBe(false);
    // Başkasının kaydı görünmez
    expect(JSON.stringify(me.body)).not.toContain('veli');

    expect((await request(app).get(`/api/courses/${courseId}/attendance/me`).set(as(dis))).status).toBe(403);
    expect((await request(app).get(`/api/courses/${courseId}/attendance/me`).set(as(hoca))).status).toBe(403);
  });

  test('report.csv: öğrenci × oturum matrisi, Türkçe etiketler ve oran; yalnızca eğitmen', async () => {
    const s1 = await addSession({ startsAt: '2026-10-01T07:00:00.000Z', title: '=Hafta 1' });
    const s2 = await addSession({ startsAt: '2026-10-08T07:00:00.000Z', title: '' });
    await mark(s1.id, [{ studentId: ali.id, status: 'present' }, { studentId: veli.id, status: 'late' }]);
    await mark(s2.id, [{ studentId: ali.id, status: 'absent' }, { studentId: veli.id, status: 'excused' }]);

    const res = await request(app).get(`/api/courses/${courseId}/attendance/report.csv`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('YK101-yoklama.csv');
    const lines = res.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe("Ad Soyad;E-posta;'=Hafta 1 (1.10.2026 10:00);8.10.2026 10:00;Var;Geç;Yok;İzinli;Katılım oranı (%)");
    expect(lines[1]).toBe(`ali;ali${DOMAIN};Var;Yok;1;0;1;0;50`);
    expect(lines[2]).toBe(`veli;veli${DOMAIN};Geç;İzinli;0;1;0;1;100`);

    expect((await request(app).get(`/api/courses/${courseId}/attendance/report.csv`).set(as(ali))).status).toBe(403);
    expect((await request(app).get(`/api/courses/${courseId}/attendance/report.csv`).set(as(hoca2))).status).toBe(403);
  });
});
