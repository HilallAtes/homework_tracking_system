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

async function insertAssignment(courseId, overrides = {}) {
  const a = {
    title: 'Ödev 1 — Gereksinim Analizi',
    dueAt: '2026-11-02T20:59:00.000Z',
    weight: 20,
    maxPoints: 100,
    allowedExtensions: ['pdf', 'docx'],
    maxFileSizeBytes: 10485760,
    latePolicy: 'closed',
    lateWindowHours: 0,
    latePenaltyPercent: 0,
    missingCountsAsZero: true,
    ...overrides,
  };
  const { rows: [row] } = await client.query(
    `INSERT INTO assignments (
       course_id, title, due_at, weight, max_points,
       allowed_extensions, max_file_size_bytes,
       late_policy, late_window_hours, late_penalty_percent, missing_counts_as_zero
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      courseId,
      a.title,
      a.dueAt,
      a.weight,
      a.maxPoints,
      a.allowedExtensions,
      a.maxFileSizeBytes,
      a.latePolicy,
      a.lateWindowHours,
      a.latePenaltyPercent,
      a.missingCountsAsZero,
    ],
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

describe('assignments', () => {
  let course;

  beforeEach(async () => {
    const instructor = await insertUser({ email: 'egitmen@example.com', role: 'instructor' });
    course = await insertCourse(instructor.id);
  });

  test('varsayılanlar: taslak olarak oluşur, zaman damgaları ve varsayılan kurallar dolu', async () => {
    const { rows: [a] } = await client.query(
      `INSERT INTO assignments (course_id, title, due_at)
       VALUES ($1, 'Ödev 1', '2026-11-02T20:59:00.000Z') RETURNING *`,
      [course.id],
    );
    expect(a.description).toBe('');
    expect(a.weight).toBe(20);
    expect(a.max_points).toBe(100);
    expect(a.allowed_extensions).toEqual(['pdf']);
    expect(a.max_file_size_bytes).toBe(10485760);
    expect(a.late_policy).toBe('closed');
    expect(a.late_window_hours).toBe(0);
    expect(a.late_penalty_percent).toBe(0);
    expect(a.missing_counts_as_zero).toBe(true);
    expect(a.is_published).toBe(false);
    expect(a.published_at).toBeNull();
    expect(a.created_at).toBeInstanceOf(Date);
    expect(a.updated_at).toBeInstanceOf(Date);
  });

  test('boş başlık reddedilir', async () => {
    await expectViolation(insertAssignment(course.id, { title: '   ' }), '23514', 'assignments_title_not_blank');
  });

  test('200 karakteri aşan başlık reddedilir', async () => {
    await expectViolation(
      insertAssignment(course.id, { title: 'a'.repeat(201) }),
      '23514',
      'assignments_title_not_blank',
    );
  });

  test('sıfır veya negatif ağırlık reddedilir', async () => {
    await expectViolation(insertAssignment(course.id, { weight: 0 }), '23514', 'assignments_weight_positive');
  });

  test('sıfır veya negatif azami puan reddedilir', async () => {
    await expectViolation(insertAssignment(course.id, { maxPoints: 0 }), '23514', 'assignments_max_points_positive');
  });

  test('boş uzantı dizisi reddedilir', async () => {
    await expectViolation(
      insertAssignment(course.id, { allowedExtensions: [] }),
      '23514',
      'assignments_allowed_extensions_not_empty',
    );
  });

  test('50 MB üstü dosya boyutu limiti reddedilir', async () => {
    await expectViolation(
      insertAssignment(course.id, { maxFileSizeBytes: 52428801 }),
      '23514',
      'assignments_max_file_size_check',
    );
  });

  test('tanımsız geç teslim politikası reddedilir', async () => {
    await expectViolation(
      insertAssignment(course.id, { latePolicy: 'invalid' }),
      '23514',
      'assignments_late_policy_check',
    );
  });

  test('closed politikasında geç teslim penceresi veya cezası 0 olmalıdır', async () => {
    await expectViolation(
      insertAssignment(course.id, { latePolicy: 'closed', lateWindowHours: 12 }),
      '23514',
      'assignments_late_window_check',
    );
  });

  test('penalty politikasında geç teslim penceresi pozitif olmalıdır', async () => {
    await expectViolation(
      insertAssignment(course.id, { latePolicy: 'penalty', lateWindowHours: 0, latePenaltyPercent: 10 }),
      '23514',
      'assignments_late_window_check',
    );
  });

  test('geçerli penalty politikası kabul edilir', async () => {
    const a = await insertAssignment(course.id, {
      latePolicy: 'penalty',
      lateWindowHours: 24,
      latePenaltyPercent: 10,
    });
    expect(a.late_policy).toBe('penalty');
    expect(a.late_window_hours).toBe(24);
    expect(a.late_penalty_percent).toBe(10);
  });

  test('UPDATE sonrası updated_at yenilenir ve ders silinince ödevleri de silinir', async () => {
    const a = await insertAssignment(course.id);
    await client.query(`UPDATE assignments SET updated_at = '2000-01-01' WHERE id = $1`, [a.id]);
    const { rows: [after] } = await client.query(
      `UPDATE assignments SET title = 'Yeni Başlık' WHERE id = $1 RETURNING updated_at`,
      [a.id],
    );
    expect(after.updated_at.getUTCFullYear()).toBeGreaterThan(2000);

    await client.query('DELETE FROM courses WHERE id = $1', [course.id]);
    const { rowCount } = await client.query('SELECT 1 FROM assignments WHERE id = $1', [a.id]);
    expect(rowCount).toBe(0);
  });
});

describe('submissions', () => {
  let course;
  let assignment;
  let student;

  beforeEach(async () => {
    const instructor = await insertUser({ email: 'egitmen@example.com', role: 'instructor' });
    course = await insertCourse(instructor.id);
    assignment = await insertAssignment(course.id);
    student = await insertUser();
  });

  const submit = (version = 1, isLate = false) => client.query(
    `INSERT INTO submissions (assignment_id, student_id, version, is_late)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [assignment.id, student.id, version, isLate],
  );

  test('öğrenci ardışık sürümlerle teslim ekleyebilir', async () => {
    const { rows: [s1] } = await submit(1, false);
    const { rows: [s2] } = await submit(2, true);
    expect(s1.version).toBe(1);
    expect(s1.is_late).toBe(false);
    expect(s1.submitted_at).toBeInstanceOf(Date);
    expect(s2.version).toBe(2);
    expect(s2.is_late).toBe(true);
  });

  test('aynı ödev ve öğrenci için aynı sürüm numarası tekrarlanamaz', async () => {
    await submit(1);
    await expectViolation(submit(1), '23505', 'submissions_assignment_student_version_key');
  });

  test('sürüm numarası 1\'den küçük olamaz', async () => {
    await expectViolation(submit(0), '23514', 'submissions_version_positive');
  });

  test('teslim almış ödev silinemez', async () => {
    await submit(1);
    await expectViolation(
      client.query('DELETE FROM assignments WHERE id = $1', [assignment.id]),
      '23503',
      'submissions_assignment_id_fkey',
    );
  });

  test('teslimi olan öğrenci silinemez', async () => {
    await submit(1);
    await expectViolation(
      client.query('DELETE FROM users WHERE id = $1', [student.id]),
      '23503',
      'submissions_student_id_fkey',
    );
  });
});
