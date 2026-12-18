const express = require('express');
const request = require('supertest');
const bcrypt = require('bcrypt');
const app = require('../src/app');
const { pool } = require('../src/db');
const { AppError } = require('../src/errors');
const { errorHandler, signToken } = require('../src/middleware');
const seedUsersCourses = require('../../db/seed/01-users-courses');

async function cleanup() {
  await pool.query("DELETE FROM courses WHERE code LIKE 'CRSTEST%'");
  await pool.query("DELETE FROM users WHERE email LIKE '%@crs-test.local'");
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

async function createUser({
  email = 'user@crs-test.local',
  fullName = 'Test Kullanıcı',
  password = 'sifre12345',
  role = 'student',
  isActive = true,
} = {}) {
  const passwordHash = await bcrypt.hash(password, 4);
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role, is_active)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, email, full_name, role, is_active, created_at`,
    [email.toLowerCase(), fullName, passwordHash, role, isActive],
  );
  return row;
}

async function createCourse({
  instructorId,
  code = 'CRSTEST101',
  name = 'Yazılım Mühendisliği',
  term = '2026 Güz',
  joinCode = 'CRST2345',
}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [code, name, term, instructorId, joinCode],
  );
  return row;
}

describe('GET /api/time', () => {
  test('giriş yapmış kullanıcıya ISO 8601 UTC sunucu saatini döner', async () => {
    const student = await createUser({ email: 'time-stu@crs-test.local', role: 'student' });
    const { token } = signToken(student);

    const before = Date.now();
    const res = await request(app)
      .get('/api/time')
      .set('Authorization', `Bearer ${token}`);
    const after = Date.now();

    expect(res.status).toBe(200);
    expect(typeof res.body.now).toBe('string');
    const parsed = Date.parse(res.body.now);
    expect(Number.isNaN(parsed)).toBe(false);
    expect(parsed).toBeGreaterThanOrEqual(before - 1000);
    expect(parsed).toBeLessThanOrEqual(after + 1000);
  });

  test('token yoksa veya geçersizse 401 UNAUTHORIZED döner', async () => {
    const noTokenRes = await request(app).get('/api/time');
    expect(noTokenRes.status).toBe(401);
    expect(noTokenRes.body.error.code).toBe('UNAUTHORIZED');

    const badTokenRes = await request(app)
      .get('/api/time')
      .set('Authorization', 'Bearer gecersiz.token');
    expect(badTokenRes.status).toBe(401);
    expect(badTokenRes.body.error.code).toBe('UNAUTHORIZED');
  });
});

describe('Admin uçları (/api/admin/users)', () => {
  describe('GET /api/admin/users', () => {
    test('admin kullanıcıları filtre ve sayfalamayla listeler, şifre alanı dönmez', async () => {
      const admin = await createUser({
        email: 'admin1@crs-test.local',
        fullName: 'Admin Bir',
        role: 'admin',
      });
      await createUser({
        email: 'inst1@crs-test.local',
        fullName: 'Dr. Zeynep Kaya',
        role: 'instructor',
        isActive: true,
      });
      await createUser({
        email: 'stu-pasif@crs-test.local',
        fullName: 'Pasif Öğrenci',
        role: 'student',
        isActive: false,
      });

      const token = signToken(admin).token;

      const listRes = await request(app)
        .get('/api/admin/users?q=crs-test.local&page=1&pageSize=2')
        .set('Authorization', `Bearer ${token}`);

      expect(listRes.status).toBe(200);
      expect(listRes.body.page).toBe(1);
      expect(listRes.body.pageSize).toBe(2);
      expect(listRes.body.total).toBe(3);
      expect(listRes.body.items).toHaveLength(2);
      for (const item of listRes.body.items) {
        expect(item.password).toBeUndefined();
        expect(item.password_hash).toBeUndefined();
        expect(item.passwordHash).toBeUndefined();
      }

      // role ve status filtresi
      const filteredRes = await request(app)
        .get('/api/admin/users?q=crs-test.local&role=student&status=inactive')
        .set('Authorization', `Bearer ${token}`);

      expect(filteredRes.status).toBe(200);
      expect(filteredRes.body.total).toBe(1);
      expect(filteredRes.body.items[0]).toMatchObject({
        email: 'stu-pasif@crs-test.local',
        role: 'student',
        isActive: false,
      });
    });

    test('admin olmayan kullanıcı 403 FORBIDDEN alır', async () => {
      const instructor = await createUser({ email: 'inst-forb@crs-test.local', role: 'instructor' });
      const student = await createUser({ email: 'stu-forb@crs-test.local', role: 'student' });

      const instRes = await request(app)
        .get('/api/admin/users')
        .set('Authorization', `Bearer ${signToken(instructor).token}`);
      expect(instRes.status).toBe(403);
      expect(instRes.body.error.code).toBe('FORBIDDEN');

      const stuRes = await request(app)
        .get('/api/admin/users')
        .set('Authorization', `Bearer ${signToken(student).token}`);
      expect(stuRes.status).toBe(403);
      expect(stuRes.body.error.code).toBe('FORBIDDEN');
    });

    test('geçersiz sorgu parametreleri 400 VALIDATION_ERROR döner', async () => {
      const admin = await createUser({ email: 'admin-val@crs-test.local', role: 'admin' });
      const token = signToken(admin).token;

      const res = await request(app)
        .get('/api/admin/users?role=superuser&page=0&pageSize=500')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.body.error.details)).toBe(true);
    });
  });

  describe('PATCH /api/admin/users/:id/role', () => {
    test('admin başka bir kullanıcının rolünü güncelleyebilir', async () => {
      const admin = await createUser({ email: 'admin-role@crs-test.local', role: 'admin' });
      const target = await createUser({ email: 'target-role@crs-test.local', role: 'student' });

      const res = await request(app)
        .patch(`/api/admin/users/${target.id}/role`)
        .set('Authorization', `Bearer ${signToken(admin).token}`)
        .send({ role: 'instructor' });

      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({
        id: target.id,
        email: 'target-role@crs-test.local',
        role: 'instructor',
      });
    });

    test('admin kendi rolünü değiştiremez → 409 CANNOT_MODIFY_SELF', async () => {
      const admin = await createUser({ email: 'admin-self@crs-test.local', role: 'admin' });

      const res = await request(app)
        .patch(`/api/admin/users/${admin.id}/role`)
        .set('Authorization', `Bearer ${signToken(admin).token}`)
        .send({ role: 'instructor' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CANNOT_MODIFY_SELF');
    });

    test('dersi olan eğitmenin rolü değiştirilemez → 409 CONFLICT', async () => {
      const admin = await createUser({ email: 'admin-conf@crs-test.local', role: 'admin' });
      const instructor = await createUser({ email: 'inst-conf@crs-test.local', role: 'instructor' });
      await createCourse({ instructorId: instructor.id, code: 'CRSTEST900', joinCode: 'CONF900X' });

      const res = await request(app)
        .patch(`/api/admin/users/${instructor.id}/role`)
        .set('Authorization', `Bearer ${signToken(admin).token}`)
        .send({ role: 'student' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CONFLICT');
    });

    test('var olmayan kullanıcı 404 NOT_FOUND, geçersiz rol veya id 400 VALIDATION_ERROR döner', async () => {
      const admin = await createUser({ email: 'admin-404@crs-test.local', role: 'admin' });
      const token = signToken(admin).token;

      const notFound = await request(app)
        .patch('/api/admin/users/999999/role')
        .set('Authorization', `Bearer ${token}`)
        .send({ role: 'instructor' });
      expect(notFound.status).toBe(404);
      expect(notFound.body.error.code).toBe('NOT_FOUND');

      const badBody = await request(app)
        .patch(`/api/admin/users/${admin.id}/role`)
        .set('Authorization', `Bearer ${token}`)
        .send({ role: 'teacher' });
      expect(badBody.status).toBe(400);
      expect(badBody.body.error.code).toBe('VALIDATION_ERROR');

      const badId = await request(app)
        .patch('/api/admin/users/abc/role')
        .set('Authorization', `Bearer ${token}`)
        .send({ role: 'instructor' });
      expect(badId.status).toBe(400);
      expect(badId.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('PATCH /api/admin/users/:id/status', () => {
    test('admin kullanıcıyı pasifleştirebilir ve kullanıcının mevcut token\'ı anında geçersiz olur', async () => {
      const admin = await createUser({ email: 'admin-stat@crs-test.local', role: 'admin' });
      const student = await createUser({ email: 'stu-stat@crs-test.local', role: 'student' });
      const studentToken = signToken(student).token;

      const res = await request(app)
        .patch(`/api/admin/users/${student.id}/status`)
        .set('Authorization', `Bearer ${signToken(admin).token}`)
        .send({ isActive: false });

      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({
        id: student.id,
        isActive: false,
      });

      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${studentToken}`);
      expect(meRes.status).toBe(401);
      expect(meRes.body.error.code).toBe('UNAUTHORIZED');
    });

    test('admin kendini pasifleştiremez → 409 CANNOT_MODIFY_SELF', async () => {
      const admin = await createUser({ email: 'admin-selfstat@crs-test.local', role: 'admin' });

      const res = await request(app)
        .patch(`/api/admin/users/${admin.id}/status`)
        .set('Authorization', `Bearer ${signToken(admin).token}`)
        .send({ isActive: false });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CANNOT_MODIFY_SELF');
    });

    test('olmayan kullanıcı 404, geçersiz gövde 400, yetkisiz rol 403 alır', async () => {
      const admin = await createUser({ email: 'admin-stat2@crs-test.local', role: 'admin' });
      const student = await createUser({ email: 'stu-stat2@crs-test.local', role: 'student' });

      const forbidden = await request(app)
        .patch(`/api/admin/users/${admin.id}/status`)
        .set('Authorization', `Bearer ${signToken(student).token}`)
        .send({ isActive: false });
      expect(forbidden.status).toBe(403);
      expect(forbidden.body.error.code).toBe('FORBIDDEN');

      const notFound = await request(app)
        .patch('/api/admin/users/999999/status')
        .set('Authorization', `Bearer ${signToken(admin).token}`)
        .send({ isActive: false });
      expect(notFound.status).toBe(404);
      expect(notFound.body.error.code).toBe('NOT_FOUND');

      const badBody = await request(app)
        .patch(`/api/admin/users/${student.id}/status`)
        .set('Authorization', `Bearer ${signToken(admin).token}`)
        .send({ isActive: 'hayir' });
      expect(badBody.status).toBe(400);
      expect(badBody.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});

describe('Ders uçları (/api/courses)', () => {
  describe('POST /api/courses', () => {
    test('eğitmen ders oluşturur, 201 ve 0/O/1/I içermeyen 8 karakterli joinCode döner', async () => {
      const instructor = await createUser({
        email: 'inst-create@crs-test.local',
        fullName: 'Dr. Ayşe Demir',
        role: 'instructor',
      });

      const res = await request(app)
        .post('/api/courses')
        .set('Authorization', `Bearer ${signToken(instructor).token}`)
        .send({
          code: 'CRSTEST317',
          name: 'Yazılım Mühendisliği',
          term: '2026 Güz',
        });

      expect(res.status).toBe(201);
      expect(res.body.course).toMatchObject({
        code: 'CRSTEST317',
        name: 'Yazılım Mühendisliği',
        term: '2026 Güz',
        instructor: { id: instructor.id, fullName: 'Dr. Ayşe Demir' },
        studentCount: 0,
      });
      expect(res.body.course.joinCode).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
      expect(typeof res.body.course.createdAt).toBe('string');
    });

    test('öğrenci veya admin ders oluşturamaz → 403 FORBIDDEN', async () => {
      const student = await createUser({ email: 'stu-create@crs-test.local', role: 'student' });
      const admin = await createUser({ email: 'adm-create@crs-test.local', role: 'admin' });

      const stuRes = await request(app)
        .post('/api/courses')
        .set('Authorization', `Bearer ${signToken(student).token}`)
        .send({ code: 'CRSTEST1', name: 'Ders', term: '2026 Güz' });
      expect(stuRes.status).toBe(403);
      expect(stuRes.body.error.code).toBe('FORBIDDEN');

      const admRes = await request(app)
        .post('/api/courses')
        .set('Authorization', `Bearer ${signToken(admin).token}`)
        .send({ code: 'CRSTEST1', name: 'Ders', term: '2026 Güz' });
      expect(admRes.status).toBe(403);
      expect(admRes.body.error.code).toBe('FORBIDDEN');
    });

    test('eksik veya boş alanlarla ders oluşturma → 400 VALIDATION_ERROR', async () => {
      const instructor = await createUser({ email: 'inst-val@crs-test.local', role: 'instructor' });

      const res = await request(app)
        .post('/api/courses')
        .set('Authorization', `Bearer ${signToken(instructor).token}`)
        .send({ code: '  ', name: '', term: '' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details.length).toBeGreaterThanOrEqual(3);
    });
  });

  describe('GET /api/courses', () => {
    test('eğitmen kendi derslerini (joinCode ile), öğrenci kayıtlı olduğu dersleri (joinCode olmadan), admin tümünü görür', async () => {
      const inst1 = await createUser({ email: 'inst1-list@crs-test.local', fullName: 'Eğitmen 1', role: 'instructor' });
      const inst2 = await createUser({ email: 'inst2-list@crs-test.local', fullName: 'Eğitmen 2', role: 'instructor' });
      const stu1 = await createUser({ email: 'stu1-list@crs-test.local', role: 'student' });
      const stu2 = await createUser({ email: 'stu2-list@crs-test.local', role: 'student' });
      const admin = await createUser({ email: 'adm-list@crs-test.local', role: 'admin' });

      const c1 = await createCourse({ instructorId: inst1.id, code: 'CRSTEST101', joinCode: 'CRST101A' });
      const c2 = await createCourse({ instructorId: inst2.id, code: 'CRSTEST102', joinCode: 'CRST102B' });

      await pool.query(
        'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)',
        [c1.id, stu1.id, stu2.id],
      );

      // Eğitmen 1 yalnızca c1'i görür ve joinCode vardır
      const instRes = await request(app)
        .get('/api/courses')
        .set('Authorization', `Bearer ${signToken(inst1).token}`);
      expect(instRes.status).toBe(200);
      expect(instRes.body.items).toHaveLength(1);
      expect(instRes.body.items[0]).toMatchObject({
        id: c1.id,
        code: 'CRSTEST101',
        joinCode: 'CRST101A',
        studentCount: 2,
      });

      // Öğrenci 1 yalnızca c1'i görür, joinCode alanı yoktur ama studentCount 2'dir
      const stuRes = await request(app)
        .get('/api/courses')
        .set('Authorization', `Bearer ${signToken(stu1).token}`);
      expect(stuRes.status).toBe(200);
      expect(stuRes.body.items).toHaveLength(1);
      expect(stuRes.body.items[0].id).toBe(c1.id);
      expect(stuRes.body.items[0].studentCount).toBe(2);
      expect(stuRes.body.items[0].joinCode).toBeUndefined();

      // Admin hem c1 hem c2'yi joinCode ile görür
      const admRes = await request(app)
        .get('/api/courses')
        .set('Authorization', `Bearer ${signToken(admin).token}`);
      expect(admRes.status).toBe(200);
      const c1InAdmin = admRes.body.items.find((c) => c.id === c1.id);
      const c2InAdmin = admRes.body.items.find((c) => c.id === c2.id);
      expect(c1InAdmin).toBeDefined();
      expect(c1InAdmin.joinCode).toBe('CRST101A');
      expect(c2InAdmin).toBeDefined();
      expect(c2InAdmin.joinCode).toBe('CRST102B');
    });

    test('oturum açmamış kullanıcı 401 UNAUTHORIZED alır', async () => {
      const res = await request(app).get('/api/courses');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('GET /api/courses/catalog ve POST /api/courses/:id/enroll', () => {
    test('öğrenci tüm dersleri katılma kodu olmadan, kayıt durumuyla görür', async () => {
      const instructor = await createUser({ email: 'inst-cat@crs-test.local', fullName: 'Dr. Can', role: 'instructor' });
      const student = await createUser({ email: 'stu-cat@crs-test.local', role: 'student' });
      const c1 = await createCourse({ instructorId: instructor.id, code: 'CRSTEST301', joinCode: 'CAT301XA' });
      const c2 = await createCourse({ instructorId: instructor.id, code: 'CRSTEST302', joinCode: 'CAT302XA' });
      await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)', [c1.id, student.id]);

      const res = await request(app)
        .get('/api/courses/catalog')
        .set('Authorization', `Bearer ${signToken(student).token}`);

      expect(res.status).toBe(200);
      const mine = res.body.items.filter((c) => c.code.startsWith('CRSTEST3'));
      expect(mine.map((c) => c.code)).toEqual(['CRSTEST301', 'CRSTEST302']);
      expect(mine.find((c) => c.id === c1.id)).toMatchObject({ enrolled: true, studentCount: 1 });
      expect(mine.find((c) => c.id === c2.id)).toMatchObject({
        enrolled: false,
        studentCount: 0,
        instructor: { id: instructor.id, fullName: 'Dr. Can' },
      });
      res.body.items.forEach((c) => expect(c.joinCode).toBeUndefined());
    });

    test('katalog yalnızca öğrenciye açık: eğitmen/admin 403, token yoksa 401', async () => {
      const instructor = await createUser({ email: 'inst-cat2@crs-test.local', role: 'instructor' });
      const admin = await createUser({ email: 'adm-cat2@crs-test.local', role: 'admin' });

      const instRes = await request(app)
        .get('/api/courses/catalog')
        .set('Authorization', `Bearer ${signToken(instructor).token}`);
      expect(instRes.status).toBe(403);

      const adminRes = await request(app)
        .get('/api/courses/catalog')
        .set('Authorization', `Bearer ${signToken(admin).token}`);
      expect(adminRes.status).toBe(403);

      const anonRes = await request(app).get('/api/courses/catalog');
      expect(anonRes.status).toBe(401);
    });

    test('öğrenci katalogdan kodsuz kaydolur → 201; ikinci kez 409, olmayan ders 404', async () => {
      const instructor = await createUser({ email: 'inst-enr@crs-test.local', role: 'instructor' });
      const student = await createUser({ email: 'stu-enr@crs-test.local', role: 'student' });
      const course = await createCourse({ instructorId: instructor.id, code: 'CRSTEST311', joinCode: 'ENR311XA' });
      const token = signToken(student).token;

      const res = await request(app)
        .post(`/api/courses/${course.id}/enroll`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(201);
      expect(res.body.course).toMatchObject({ id: course.id, code: 'CRSTEST311', studentCount: 1 });
      expect(res.body.course.joinCode).toBeUndefined();

      // Kayıt sonrası ders "Derslerim"de ve detayda erişilebilir
      const listRes = await request(app).get('/api/courses').set('Authorization', `Bearer ${token}`);
      expect(listRes.body.items.map((c) => c.id)).toContain(course.id);
      const detailRes = await request(app).get(`/api/courses/${course.id}`).set('Authorization', `Bearer ${token}`);
      expect(detailRes.status).toBe(200);

      const dupRes = await request(app)
        .post(`/api/courses/${course.id}/enroll`)
        .set('Authorization', `Bearer ${token}`);
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.error.code).toBe('ALREADY_ENROLLED');

      const missingRes = await request(app)
        .post('/api/courses/999999999/enroll')
        .set('Authorization', `Bearer ${token}`);
      expect(missingRes.status).toBe(404);
      expect(missingRes.body.error.code).toBe('NOT_FOUND');
    });

    test('eğitmen katalogdan kaydolamaz → 403, geçersiz kimlik → 400', async () => {
      const instructor = await createUser({ email: 'inst-enr2@crs-test.local', role: 'instructor' });
      const student = await createUser({ email: 'stu-enr2@crs-test.local', role: 'student' });
      const course = await createCourse({ instructorId: instructor.id, code: 'CRSTEST312', joinCode: 'ENR312XA' });

      const forbiddenRes = await request(app)
        .post(`/api/courses/${course.id}/enroll`)
        .set('Authorization', `Bearer ${signToken(instructor).token}`);
      expect(forbiddenRes.status).toBe(403);

      const badIdRes = await request(app)
        .post('/api/courses/abc/enroll')
        .set('Authorization', `Bearer ${signToken(student).token}`);
      expect(badIdRes.status).toBe(400);
      expect(badIdRes.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /api/courses/join', () => {
    test('öğrenci katılma koduyla (küçük/büyük harf duyarsız) derse kaydolur → 201 ve joinCode dönmez', async () => {
      const instructor = await createUser({ email: 'inst-join@crs-test.local', fullName: 'Dr. Ayşe', role: 'instructor' });
      const student = await createUser({ email: 'stu-join@crs-test.local', role: 'student' });
      const course = await createCourse({ instructorId: instructor.id, code: 'CRSTEST201', joinCode: 'JOIN201X' });

      const res = await request(app)
        .post('/api/courses/join')
        .set('Authorization', `Bearer ${signToken(student).token}`)
        .send({ joinCode: '  join201x ' });

      expect(res.status).toBe(201);
      expect(res.body.course).toMatchObject({
        id: course.id,
        code: 'CRSTEST201',
        studentCount: 1,
        instructor: { id: instructor.id, fullName: 'Dr. Ayşe' },
      });
      expect(res.body.course.joinCode).toBeUndefined();
    });

    test('aynı derse ikinci kez katılma 409 ALREADY_ENROLLED, geçersiz kod 404 INVALID_JOIN_CODE döner', async () => {
      const instructor = await createUser({ email: 'inst-join2@crs-test.local', role: 'instructor' });
      const student = await createUser({ email: 'stu-join2@crs-test.local', role: 'student' });
      await createCourse({ instructorId: instructor.id, code: 'CRSTEST202', joinCode: 'JOIN202X' });
      const token = signToken(student).token;

      await request(app)
        .post('/api/courses/join')
        .set('Authorization', `Bearer ${token}`)
        .send({ joinCode: 'JOIN202X' });

      const dupRes = await request(app)
        .post('/api/courses/join')
        .set('Authorization', `Bearer ${token}`)
        .send({ joinCode: 'JOIN202X' });
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.error.code).toBe('ALREADY_ENROLLED');

      const notFoundRes = await request(app)
        .post('/api/courses/join')
        .set('Authorization', `Bearer ${token}`)
        .send({ joinCode: 'YOKKOD99' });
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.body.error.code).toBe('INVALID_JOIN_CODE');
    });

    test('eğitmen derse katılamaz → 403 FORBIDDEN, boş kod → 400 VALIDATION_ERROR', async () => {
      const instructor = await createUser({ email: 'inst-join3@crs-test.local', role: 'instructor' });
      const student = await createUser({ email: 'stu-join3@crs-test.local', role: 'student' });

      const forbiddenRes = await request(app)
        .post('/api/courses/join')
        .set('Authorization', `Bearer ${signToken(instructor).token}`)
        .send({ joinCode: 'JOIN202X' });
      expect(forbiddenRes.status).toBe(403);
      expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');

      const badBodyRes = await request(app)
        .post('/api/courses/join')
        .set('Authorization', `Bearer ${signToken(student).token}`)
        .send({ joinCode: '   ' });
      expect(badBodyRes.status).toBe(400);
      expect(badBodyRes.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /api/courses/:id', () => {
    test('dersin eğitmeni, kayıtlı öğrenci ve admin ders detayını görebilir', async () => {
      const instructor = await createUser({ email: 'inst-det@crs-test.local', fullName: 'Dr. Demir', role: 'instructor' });
      const enrolledStu = await createUser({ email: 'stu-det@crs-test.local', role: 'student' });
      const admin = await createUser({ email: 'adm-det@crs-test.local', role: 'admin' });
      const course = await createCourse({ instructorId: instructor.id, code: 'CRSTEST301', joinCode: 'DET301XX' });

      await pool.query(
        'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)',
        [course.id, enrolledStu.id],
      );

      const instRes = await request(app)
        .get(`/api/courses/${course.id}`)
        .set('Authorization', `Bearer ${signToken(instructor).token}`);
      expect(instRes.status).toBe(200);
      expect(instRes.body.course.joinCode).toBe('DET301XX');
      expect(instRes.body.course.studentCount).toBe(1);

      const stuRes = await request(app)
        .get(`/api/courses/${course.id}`)
        .set('Authorization', `Bearer ${signToken(enrolledStu).token}`);
      expect(stuRes.status).toBe(200);
      expect(stuRes.body.course.id).toBe(course.id);
      expect(stuRes.body.course.joinCode).toBeUndefined();

      const admRes = await request(app)
        .get(`/api/courses/${course.id}`)
        .set('Authorization', `Bearer ${signToken(admin).token}`);
      expect(admRes.status).toBe(200);
      expect(admRes.body.course.joinCode).toBe('DET301XX');
    });

    test('başka eğitmen veya kayıtsız öğrenci 403 FORBIDDEN, olmayan ders 404 NOT_FOUND alır', async () => {
      const owner = await createUser({ email: 'owner-det@crs-test.local', role: 'instructor' });
      const otherInst = await createUser({ email: 'other-det@crs-test.local', role: 'instructor' });
      const unenrolledStu = await createUser({ email: 'unstu-det@crs-test.local', role: 'student' });
      const course = await createCourse({ instructorId: owner.id, code: 'CRSTEST302', joinCode: 'DET302XX' });

      const otherInstRes = await request(app)
        .get(`/api/courses/${course.id}`)
        .set('Authorization', `Bearer ${signToken(otherInst).token}`);
      expect(otherInstRes.status).toBe(403);
      expect(otherInstRes.body.error.code).toBe('FORBIDDEN');

      const unenrolledRes = await request(app)
        .get(`/api/courses/${course.id}`)
        .set('Authorization', `Bearer ${signToken(unenrolledStu).token}`);
      expect(unenrolledRes.status).toBe(403);
      expect(unenrolledRes.body.error.code).toBe('FORBIDDEN');

      const notFoundRes = await request(app)
        .get('/api/courses/999999')
        .set('Authorization', `Bearer ${signToken(owner).token}`);
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.body.error.code).toBe('NOT_FOUND');

      const invalidIdRes = await request(app)
        .get('/api/courses/gecersiz')
        .set('Authorization', `Bearer ${signToken(owner).token}`);
      expect(invalidIdRes.status).toBe(400);
      expect(invalidIdRes.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /api/courses/:id/students', () => {
    test('dersin eğitmeni ve admin öğrenci listesini ada göre sıralı alır', async () => {
      const instructor = await createUser({ email: 'inst-stu@crs-test.local', role: 'instructor' });
      const admin = await createUser({ email: 'adm-stu@crs-test.local', role: 'admin' });
      const stuZ = await createUser({ email: 'zeynep@crs-test.local', fullName: 'Zeynep Çelik', role: 'student' });
      const stuA = await createUser({ email: 'ali@crs-test.local', fullName: 'Ali Yılmaz', role: 'student' });
      const course = await createCourse({ instructorId: instructor.id, code: 'CRSTEST401', joinCode: 'STU401XX' });

      await pool.query(
        'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($1, $3)',
        [course.id, stuZ.id, stuA.id],
      );

      const instRes = await request(app)
        .get(`/api/courses/${course.id}/students`)
        .set('Authorization', `Bearer ${signToken(instructor).token}`);

      expect(instRes.status).toBe(200);
      expect(instRes.body.items).toHaveLength(2);
      expect(instRes.body.items[0]).toMatchObject({
        id: stuA.id,
        fullName: 'Ali Yılmaz',
        email: 'ali@crs-test.local',
      });
      expect(typeof instRes.body.items[0].enrolledAt).toBe('string');
      expect(instRes.body.items[1]).toMatchObject({
        id: stuZ.id,
        fullName: 'Zeynep Çelik',
        email: 'zeynep@crs-test.local',
      });

      const admRes = await request(app)
        .get(`/api/courses/${course.id}/students`)
        .set('Authorization', `Bearer ${signToken(admin).token}`);
      expect(admRes.status).toBe(200);
      expect(admRes.body.items).toHaveLength(2);
    });

    test('öğrenci veya başka eğitmen 403 FORBIDDEN, olmayan ders 404 NOT_FOUND alır', async () => {
      const owner = await createUser({ email: 'owner-stu@crs-test.local', role: 'instructor' });
      const otherInst = await createUser({ email: 'other-stu@crs-test.local', role: 'instructor' });
      const student = await createUser({ email: 'stu-stu@crs-test.local', role: 'student' });
      const course = await createCourse({ instructorId: owner.id, code: 'CRSTEST402', joinCode: 'STU402XX' });

      await pool.query(
        'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)',
        [course.id, student.id],
      );

      const stuRes = await request(app)
        .get(`/api/courses/${course.id}/students`)
        .set('Authorization', `Bearer ${signToken(student).token}`);
      expect(stuRes.status).toBe(403);
      expect(stuRes.body.error.code).toBe('FORBIDDEN');

      const otherInstRes = await request(app)
        .get(`/api/courses/${course.id}/students`)
        .set('Authorization', `Bearer ${signToken(otherInst).token}`);
      expect(otherInstRes.status).toBe(403);
      expect(otherInstRes.body.error.code).toBe('FORBIDDEN');

      const notFoundRes = await request(app)
        .get('/api/courses/999999/students')
        .set('Authorization', `Bearer ${signToken(owner).token}`);
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.body.error.code).toBe('NOT_FOUND');
    });
  });
});

describe('errorHandler middleware', () => {
  test('AppError, bozuk JSON ve beklenmeyen 500 hatalarını ortak biçime çevirir', async () => {
    const testApp = express();
    testApp.use(express.json());
    testApp.post('/echo', (req, res) => res.json(req.body));
    testApp.get('/app-error', () => {
      throw new AppError(403, 'FORBIDDEN', 'Yetkisiz işlem');
    });
    testApp.get('/unexpected', () => {
      throw new Error('Veritabanı çöktü');
    });
    testApp.use(errorHandler);

    const appErrRes = await request(testApp).get('/app-error');
    expect(appErrRes.status).toBe(403);
    expect(appErrRes.body).toEqual({
      error: {
        code: 'FORBIDDEN',
        message: 'Yetkisiz işlem',
      },
    });

    const badJsonRes = await request(testApp)
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send('{ bozuk json ');
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body.error.code).toBe('VALIDATION_ERROR');

    const unexpectedRes = await request(testApp).get('/unexpected');
    expect(unexpectedRes.status).toBe(500);
    expect(unexpectedRes.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Sunucu hatası oluştu',
      },
    });
  });
});

describe('Seed verisi (01-users-courses)', () => {
  test('tekrar çalıştırılabilir (idempotent) ve 1 admin, 2 eğitmen, 5 öğrenci, 2 ders oluşturur', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await seedUsersCourses(client);
      await seedUsersCourses(client); // ikinci kez çalıştırıldığında hata vermemeli
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const { rows: seedUsers } = await pool.query(
      "SELECT role, COUNT(*)::int AS cnt FROM users WHERE email LIKE '%@ogr.edu.tr' GROUP BY role",
    );
    const countsByRole = Object.fromEntries(seedUsers.map((r) => [r.role, r.cnt]));
    expect(countsByRole.admin).toBeGreaterThanOrEqual(1);
    expect(countsByRole.instructor).toBeGreaterThanOrEqual(2);
    expect(countsByRole.student).toBeGreaterThanOrEqual(5);

    const { rows: seedCourses } = await pool.query(
      "SELECT code, join_code FROM courses WHERE join_code IN ('K7M2QX9A', 'P4N8R3TW') ORDER BY code",
    );
    expect(seedCourses).toEqual([
      { code: 'CEN304', join_code: 'P4N8R3TW' },
      { code: 'CEN317', join_code: 'K7M2QX9A' },
    ]);

    // Seed hesabıyla giriş yapılabilmeli
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@ogr.edu.tr', password: process.env.SEED_PASSWORD || 'gizli1234' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.role).toBe('admin');
  });
});
