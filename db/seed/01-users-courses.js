const path = require('path');

const bcrypt = require(
  require.resolve('bcrypt', { paths: [path.join(__dirname, '../../api')] }),
);

const DEFAULT_PASSWORD = process.env.SEED_PASSWORD || 'gizli1234';
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS) || 10;

const SEED_USERS = [
  {
    email: 'admin@ogr.edu.tr',
    fullName: 'Sistem Yöneticisi',
    role: 'admin',
  },
  {
    email: 'ayse.demir@ogr.edu.tr',
    fullName: 'Dr. Ayşe Demir',
    role: 'instructor',
  },
  {
    email: 'mehmet.kaya@ogr.edu.tr',
    fullName: 'Doç. Dr. Mehmet Kaya',
    role: 'instructor',
  },
  {
    email: 'ali.yilmaz@ogr.edu.tr',
    fullName: 'Ali Yılmaz',
    role: 'student',
  },
  {
    email: 'can.oz@ogr.edu.tr',
    fullName: 'Can Öz',
    role: 'student',
  },
  {
    email: 'zeynep.celik@ogr.edu.tr',
    fullName: 'Zeynep Çelik',
    role: 'student',
  },
  {
    email: 'elif.sahin@ogr.edu.tr',
    fullName: 'Elif Şahin',
    role: 'student',
  },
  {
    email: 'burak.aydin@ogr.edu.tr',
    fullName: 'Burak Aydın',
    role: 'student',
  },
];

const SEED_COURSES = [
  {
    code: 'CEN317',
    name: 'Yazılım Mühendisliği',
    term: '2026 Güz',
    instructorEmail: 'ayse.demir@ogr.edu.tr',
    joinCode: 'K7M2QX9A',
    studentEmails: [
      'ali.yilmaz@ogr.edu.tr',
      'can.oz@ogr.edu.tr',
      'zeynep.celik@ogr.edu.tr',
      'elif.sahin@ogr.edu.tr',
      'burak.aydin@ogr.edu.tr',
    ],
  },
  {
    code: 'CEN304',
    name: 'Veritabanı Yönetim Sistemleri',
    term: '2026 Güz',
    instructorEmail: 'mehmet.kaya@ogr.edu.tr',
    joinCode: 'P4N8R3TW',
    studentEmails: [
      'ali.yilmaz@ogr.edu.tr',
      'can.oz@ogr.edu.tr',
      'zeynep.celik@ogr.edu.tr',
    ],
  },
];

module.exports = async (client) => {
  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, BCRYPT_ROUNDS);
  const usersByEmail = new Map();

  for (const u of SEED_USERS) {
    const { rows } = await client.query(
      `INSERT INTO users (email, full_name, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (email) DO UPDATE
         SET full_name = EXCLUDED.full_name,
             password_hash = EXCLUDED.password_hash,
             role = EXCLUDED.role,
             is_active = TRUE
       RETURNING id, email, role`,
      [u.email, u.fullName, passwordHash, u.role],
    );
    usersByEmail.set(rows[0].email, rows[0]);
  }

  for (const c of SEED_COURSES) {
    const instructor = usersByEmail.get(c.instructorEmail);
    const { rows } = await client.query(
      `INSERT INTO courses (code, name, term, instructor_id, join_code)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (join_code) DO UPDATE
         SET code = EXCLUDED.code,
             name = EXCLUDED.name,
             term = EXCLUDED.term,
             instructor_id = EXCLUDED.instructor_id
       RETURNING id, code, join_code`,
      [c.code, c.name, c.term, instructor.id, c.joinCode],
    );
    const course = rows[0];

    for (const studentEmail of c.studentEmails) {
      const student = usersByEmail.get(studentEmail);
      await client.query(
        `INSERT INTO enrollments (course_id, student_id)
         VALUES ($1, $2)
         ON CONFLICT (course_id, student_id) DO NOTHING`,
        [course.id, student.id],
      );
    }
  }
};
