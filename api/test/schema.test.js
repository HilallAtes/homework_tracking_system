// Şema v1 (#4) kısıtlarının veritabanında gerçekten uygulandığını doğrular.
// Testler migration'ların uygulanmış olmasını bekler (CI'da `npm run migrate` önce çalışır).
// Her test kendi transaction'ında çalışır ve sonunda geri alınır; veritabanında iz kalmaz.
const { pool } = require('../src/db');

let client;

beforeEach(async () => {
  client = await pool.connect();
  await client.query('BEGIN');
});

afterEach(async () => {
  await client.query('ROLLBACK');
  client.release();
});

afterAll(() => pool.end());

async function insertUser(overrides = {}) {
  const u = { email: 'ogrenci@example.com', fullName: 'Ayşe Yılmaz', role: 'student', ...overrides };
  const { rows: [row] } = await client.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, 'hash', $3) RETURNING *`,
    [u.email, u.fullName, u.role],
  );
  return row;
}

async function insertCourse(instructorId, joinCode = 'ABC123') {
  const { rows: [row] } = await client.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('CEN317', 'Yazılım Mühendisliği', '2026-Güz', $1, $2) RETURNING *`,
    [instructorId, joinCode],
  );
  return row;
}

// Hatanın hangi kısıttan geldiğini kontrol eder (23505 unique, 23514 check, 23503 FK)
async function expectViolation(promise, sqlState, constraint) {
  await expect(promise).rejects.toMatchObject({ code: sqlState, constraint });
}

describe('users', () => {
  test('varsayılanlar: rol student, aktif, zaman damgaları dolu', async () => {
    const { rows: [u] } = await client.query(
      `INSERT INTO users (email, full_name, password_hash) VALUES ('a@example.com', 'Ali', 'h') RETURNING *`,
    );
    expect(u.role).toBe('student');
    expect(u.is_active).toBe(true);
    expect(u.created_at).toBeInstanceOf(Date);
    expect(u.updated_at).toBeInstanceOf(Date);
  });

  test('aynı e-posta ikinci kez eklenemez', async () => {
    await insertUser();
    await expectViolation(insertUser({ fullName: 'Başka Biri' }), '23505', 'users_email_key');
  });

  test('büyük harfli e-posta reddedilir', async () => {
    await expectViolation(insertUser({ email: 'Ogrenci@Example.com' }), '23514', 'users_email_lowercase');
  });

  test('tanımsız rol reddedilir', async () => {
    await expectViolation(insertUser({ role: 'superuser' }), '23514', 'users_role_check');
  });

  test('üç rol de kabul edilir', async () => {
    for (const role of ['admin', 'instructor', 'student']) {
      const u = await insertUser({ email: `${role}@example.com`, role });
      expect(u.role).toBe(role);
    }
  });

  test('UPDATE sonrası updated_at yenilenir', async () => {
    const u = await insertUser();
    // now() transaction başlangıç saatini döner; farkı görmek için eski bir değer yazıyoruz
    await client.query(`UPDATE users SET updated_at = '2000-01-01' WHERE id = $1`, [u.id]);
    const { rows: [after] } = await client.query(
      `UPDATE users SET full_name = 'Ayşe Demir' WHERE id = $1 RETURNING updated_at`, [u.id]);
    expect(after.updated_at.getUTCFullYear()).toBeGreaterThan(2000);
  });
});

describe('courses', () => {
  test('aynı katılma kodu iki derste kullanılamaz', async () => {
    const instructor = await insertUser({ email: 'egitmen@example.com', role: 'instructor' });
    await insertCourse(instructor.id, 'KOD001');
    await expectViolation(insertCourse(instructor.id, 'KOD001'), '23505', 'courses_join_code_key');
  });

  test('var olmayan eğitmenle ders açılamaz', async () => {
    await expectViolation(insertCourse(999999), '23503', 'courses_instructor_id_fkey');
  });

  test('dersi olan eğitmen silinemez', async () => {
    const instructor = await insertUser({ email: 'egitmen@example.com', role: 'instructor' });
    await insertCourse(instructor.id);
    await expectViolation(
      client.query('DELETE FROM users WHERE id = $1', [instructor.id]), '23503', 'courses_instructor_id_fkey');
  });
});

describe('enrollments', () => {
  let course;
  let student;

  beforeEach(async () => {
    const instructor = await insertUser({ email: 'egitmen@example.com', role: 'instructor' });
    course = await insertCourse(instructor.id);
    student = await insertUser();
  });

  const enroll = () => client.query(
    'INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2) RETURNING *', [course.id, student.id]);

  test('öğrenci derse kaydolabilir', async () => {
    const { rows: [e] } = await enroll();
    expect(e.enrolled_at).toBeInstanceOf(Date);
  });

  test('aynı öğrenci aynı derse iki kez kaydolamaz', async () => {
    await enroll();
    await expectViolation(enroll(), '23505', 'enrollments_course_student_key');
  });

  test('ders silinince kayıtları da silinir', async () => {
    await enroll();
    await client.query('DELETE FROM courses WHERE id = $1', [course.id]);
    const { rowCount } = await client.query('SELECT 1 FROM enrollments WHERE course_id = $1', [course.id]);
    expect(rowCount).toBe(0);
  });
});
