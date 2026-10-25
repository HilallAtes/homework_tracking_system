const express = require('express');
const request = require('supertest');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const { pool } = require('../src/db');
const {
  authenticate,
  requireRole,
  requireCourseInstructor,
  requireEnrollment,
  errorHandler,
  signToken,
} = require('../src/middleware');

async function cleanup() {
  await pool.query("DELETE FROM courses WHERE code LIKE 'AUTHTEST%'");
  await pool.query("DELETE FROM users WHERE email LIKE '%@auth-test.local'");
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

async function createUser({
  email = 'ogrenci@auth-test.local',
  fullName = 'Test Öğrenci',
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

async function createCourse(instructorId, code = 'AUTHTEST101', joinCode = 'AUTH101X') {
  const { rows: [row] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ($1, 'Test Dersi', '2026 Güz', $2, $3)
     RETURNING *`,
    [code, instructorId, joinCode],
  );
  return row;
}

describe('POST /api/auth/register', () => {
  test('geçerli bilgilerle öğrenci kaydı açar, 201 ve JWT döner, şifre hash alanı dönmez', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: '  Ali.Yilmaz@Auth-Test.Local ',
        password: 'gizli1234',
        fullName: 'Ali Yılmaz',
        role: 'admin', // gönderilse bile yok sayılmalı
      });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(typeof res.body.expiresAt).toBe('string');
    expect(res.body.user).toMatchObject({
      email: 'ali.yilmaz@auth-test.local',
      fullName: 'Ali Yılmaz',
      role: 'student',
      isActive: true,
    });
    expect(typeof res.body.user.id).toBe('number');
    expect(res.body.user.password).toBeUndefined();
    expect(res.body.user.password_hash).toBeUndefined();
    expect(res.body.user.passwordHash).toBeUndefined();

    // Veritabanında şifrenin bcrypt ile hash'lendiğini doğrula
    const { rows: [dbUser] } = await pool.query(
      'SELECT password_hash FROM users WHERE id = $1',
      [res.body.user.id],
    );
    expect(dbUser.password_hash).not.toBe('gizli1234');
    expect(await bcrypt.compare('gizli1234', dbUser.password_hash)).toBe(true);
  });

  test('aynı e-posta ile ikinci kayıt 409 EMAIL_TAKEN döner', async () => {
    await createUser({ email: 'mevcut@auth-test.local' });

    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: 'MEVCUT@auth-test.local',
        password: 'gizli1234',
        fullName: 'Başka Biri',
      });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: {
        code: 'EMAIL_TAKEN',
        message: expect.any(String),
      },
    });
  });

  test('geçersiz gövde (kısa şifre, bozuk e-posta, boş ad) 400 VALIDATION_ERROR döner', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: 'gecersiz-eposta',
        password: '123',
        fullName: '   ',
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(res.body.error.details)).toBe(true);
    expect(res.body.error.details.length).toBeGreaterThanOrEqual(3);
  });
});

describe('POST /api/auth/login', () => {
  test('doğru e-posta ve şifre ile 200 ve JWT döner, şifre hash dönmez', async () => {
    await createUser({
      email: 'ayse@auth-test.local',
      password: 'dogrusifre123',
      fullName: 'Ayşe Demir',
      role: 'instructor',
    });

    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'Ayse@Auth-Test.Local',
        password: 'dogrusifre123',
      });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(typeof res.body.expiresAt).toBe('string');
    expect(res.body.user).toMatchObject({
      email: 'ayse@auth-test.local',
      fullName: 'Ayşe Demir',
      role: 'instructor',
      isActive: true,
    });
    expect(res.body.user.password).toBeUndefined();
    expect(res.body.user.password_hash).toBeUndefined();
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  test('yanlış şifre veya olmayan e-posta 401 INVALID_CREDENTIALS döner', async () => {
    await createUser({ email: 'ali@auth-test.local', password: 'dogrusifre123' });

    const wrongPass = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ali@auth-test.local', password: 'yanlissifre' });
    expect(wrongPass.status).toBe(401);
    expect(wrongPass.body.error.code).toBe('INVALID_CREDENTIALS');

    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'yok@auth-test.local', password: 'dogrusifre123' });
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  test('pasif kullanıcı giriş yapamaz → 403 ACCOUNT_DISABLED', async () => {
    await createUser({
      email: 'pasif@auth-test.local',
      password: 'dogrusifre123',
      isActive: false,
    });

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'pasif@auth-test.local', password: 'dogrusifre123' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });
});

describe('GET /api/auth/me', () => {
  test('geçerli token ile oturumdaki kullanıcıyı döner, şifre hash alanı içermez', async () => {
    const u = await createUser({ email: 'me@auth-test.local', fullName: 'Can Öz', role: 'student' });
    const { token } = signToken(u);

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      id: u.id,
      email: 'me@auth-test.local',
      fullName: 'Can Öz',
      role: 'student',
      isActive: true,
    });
    expect(res.body.user.password).toBeUndefined();
    expect(res.body.user.password_hash).toBeUndefined();
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  test('token yoksa veya bozuksa 401 UNAUTHORIZED döner', async () => {
    const noToken = await request(app).get('/api/auth/me');
    expect(noToken.status).toBe(401);
    expect(noToken.body.error.code).toBe('UNAUTHORIZED');

    const badToken = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer gecersiz.jwt.token');
    expect(badToken.status).toBe(401);
    expect(badToken.body.error.code).toBe('UNAUTHORIZED');
  });

  test('token verildikten sonra pasifleştirilen kullanıcı 401 UNAUTHORIZED alır', async () => {
    const u = await createUser({ email: 'sonradanpasif@auth-test.local' });
    const { token } = signToken(u);

    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [u.id]);

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  test('süresi dolmuş token 401 UNAUTHORIZED alır', async () => {
    const u = await createUser({ email: 'expired@auth-test.local' });
    const expiredToken = jwt.sign(
      { sub: u.id, role: u.role },
      process.env.JWT_SECRET || 'dev-secret',
      { expiresIn: -10 },
    );

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });
});

describe('Yetki middleware\'leri (requireRole, requireCourseInstructor, requireEnrollment)', () => {
  let testApp;

  beforeEach(() => {
    testApp = express();
    testApp.use(express.json());

    testApp.get(
      '/only-instructor',
      authenticate,
      requireRole('instructor'),
      (req, res) => res.json({ ok: true }),
    );

    testApp.get(
      '/courses/:id/manage',
      authenticate,
      requireCourseInstructor,
      (req, res) => res.json({ courseId: req.course.id }),
    );

    testApp.get(
      '/courses/:id/content',
      authenticate,
      requireEnrollment,
      (req, res) => res.json({ courseId: req.course.id }),
    );

    testApp.use(errorHandler);
  });

  test('requireRole: doğru rol 200, yanlış rol 403 FORBIDDEN alır', async () => {
    const instructor = await createUser({ email: 'inst@auth-test.local', role: 'instructor' });
    const student = await createUser({ email: 'stu@auth-test.local', role: 'student' });

    const okRes = await request(testApp)
      .get('/only-instructor')
      .set('Authorization', `Bearer ${signToken(instructor).token}`);
    expect(okRes.status).toBe(200);

    const forbiddenRes = await request(testApp)
      .get('/only-instructor')
      .set('Authorization', `Bearer ${signToken(student).token}`);
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.error.code).toBe('FORBIDDEN');
  });

  test('requireCourseInstructor: dersin eğitmeni 200, başka eğitmen veya öğrenci 403, olmayan ders 404 alır', async () => {
    const owner = await createUser({ email: 'owner@auth-test.local', role: 'instructor' });
    const otherInstructor = await createUser({ email: 'other@auth-test.local', role: 'instructor' });
    const student = await createUser({ email: 'stu2@auth-test.local', role: 'student' });
    const course = await createCourse(owner.id);

    const okRes = await request(testApp)
      .get(`/courses/${course.id}/manage`)
      .set('Authorization', `Bearer ${signToken(owner).token}`);
    expect(okRes.status).toBe(200);
    expect(okRes.body.courseId).toBe(course.id);

    const otherRes = await request(testApp)
      .get(`/courses/${course.id}/manage`)
      .set('Authorization', `Bearer ${signToken(otherInstructor).token}`);
    expect(otherRes.status).toBe(403);
    expect(otherRes.body.error.code).toBe('FORBIDDEN');

    const studentRes = await request(testApp)
      .get(`/courses/${course.id}/manage`)
      .set('Authorization', `Bearer ${signToken(student).token}`);
    expect(studentRes.status).toBe(403);
    expect(studentRes.body.error.code).toBe('FORBIDDEN');

    const notFoundRes = await request(testApp)
      .get('/courses/999999/manage')
      .set('Authorization', `Bearer ${signToken(owner).token}`);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.error.code).toBe('NOT_FOUND');

    const invalidIdRes = await request(testApp)
      .get('/courses/abc/manage')
      .set('Authorization', `Bearer ${signToken(owner).token}`);
    expect(invalidIdRes.status).toBe(400);
    expect(invalidIdRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('requireEnrollment: kayıtlı öğrenci 200, kayıtsız öğrenci veya eğitmen 403, olmayan ders 404 alır', async () => {
    const instructor = await createUser({ email: 'inst2@auth-test.local', role: 'instructor' });
    const enrolledStudent = await createUser({ email: 'enrolled@auth-test.local', role: 'student' });
    const unenrolledStudent = await createUser({ email: 'unenrolled@auth-test.local', role: 'student' });
    const course = await createCourse(instructor.id);

    await pool.query(
      'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)',
      [course.id, enrolledStudent.id],
    );

    const okRes = await request(testApp)
      .get(`/courses/${course.id}/content`)
      .set('Authorization', `Bearer ${signToken(enrolledStudent).token}`);
    expect(okRes.status).toBe(200);
    expect(okRes.body.courseId).toBe(course.id);

    const unenrolledRes = await request(testApp)
      .get(`/courses/${course.id}/content`)
      .set('Authorization', `Bearer ${signToken(unenrolledStudent).token}`);
    expect(unenrolledRes.status).toBe(403);
    expect(unenrolledRes.body.error.code).toBe('FORBIDDEN');

    const instructorRes = await request(testApp)
      .get(`/courses/${course.id}/content`)
      .set('Authorization', `Bearer ${signToken(instructor).token}`);
    expect(instructorRes.status).toBe(403);
    expect(instructorRes.body.error.code).toBe('FORBIDDEN');

    const notFoundRes = await request(testApp)
      .get('/courses/999999/content')
      .set('Authorization', `Bearer ${signToken(enrolledStudent).token}`);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.error.code).toBe('NOT_FOUND');
  });
});
