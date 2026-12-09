// Dosya tablolarının (#12) kısıtlarını doğrular. schema.test.js ile aynı düzen:
// her test kendi transaction'ında çalışır ve sonunda geri alınır.
const crypto = require('crypto');
const { pool } = require('../src/db');

let client;
let instructor;
let student;
let assignment;
let submission;

const CHECKSUM = 'a'.repeat(64);

beforeEach(async () => {
  client = await pool.connect();
  await client.query('BEGIN');
  ({ rows: [instructor] } = await client.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ('egitmen@files-schema.test', 'Eğitmen', 'h', 'instructor') RETURNING *`));
  ({ rows: [student] } = await client.query(
    `INSERT INTO users (email, full_name, password_hash)
     VALUES ('ogrenci@files-schema.test', 'Öğrenci', 'h') RETURNING *`));
  const { rows: [course] } = await client.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('CEN317', 'Yazılım Mühendisliği', '2026-Güz', $1, 'FILES001') RETURNING *`, [instructor.id]);
  ({ rows: [assignment] } = await client.query(
    `INSERT INTO assignments (course_id, title, due_at) VALUES ($1, 'Ödev 1', '2026-11-02T20:59:00Z') RETURNING *`,
    [course.id]));
  ({ rows: [submission] } = await client.query(
    'INSERT INTO submissions (assignment_id, student_id) VALUES ($1, $2) RETURNING *', [assignment.id, student.id]));
});

afterEach(async () => {
  await client.query('ROLLBACK');
  client.release();
});

afterAll(() => pool.end());

function fileFields(overrides = {}) {
  return {
    storedName: crypto.randomUUID(),
    originalName: 'odev1.pdf',
    ext: 'pdf',
    sizeBytes: 1024,
    checksum: CHECKSUM,
    ...overrides,
  };
}

async function insertSubmissionFile(overrides = {}) {
  const f = fileFields(overrides);
  const { rows: [row] } = await client.query(
    `INSERT INTO submission_files (submission_id, stored_name, original_name, ext, size_bytes, checksum_sha256)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [f.submissionId ?? submission.id, f.storedName, f.originalName, f.ext, f.sizeBytes, f.checksum],
  );
  return row;
}

async function insertAssignmentFile(overrides = {}) {
  const f = fileFields(overrides);
  const { rows: [row] } = await client.query(
    `INSERT INTO assignment_files (assignment_id, uploaded_by, stored_name, original_name, ext, size_bytes, checksum_sha256)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [assignment.id, f.uploadedBy ?? instructor.id, f.storedName, f.originalName, f.ext, f.sizeBytes, f.checksum],
  );
  return row;
}

async function expectViolation(promise, sqlState, constraint) {
  await expect(promise).rejects.toMatchObject({ code: sqlState, constraint });
}

describe('submission_files', () => {
  test('dosya satırı eklenir; stored_name UUID olarak döner', async () => {
    const f = await insertSubmissionFile({ originalName: 'Ödev 1 — Çözüm.pdf' });
    expect(f.stored_name).toMatch(/^[0-9a-f-]{36}$/);
    expect(f.original_name).toBe('Ödev 1 — Çözüm.pdf');
    expect(f.created_at).toBeInstanceOf(Date);
  });

  test('bir teslim sürümüne ikinci dosya eklenemez', async () => {
    await insertSubmissionFile();
    await expectViolation(insertSubmissionFile(), '23505', 'submission_files_submission_id_key');
  });

  test('aynı UUID iki kez kullanılamaz', async () => {
    const { rows: [v2] } = await client.query(
      'INSERT INTO submissions (assignment_id, student_id, version) VALUES ($1, $2, 2) RETURNING *',
      [assignment.id, student.id]);
    const storedName = crypto.randomUUID();
    await insertSubmissionFile({ storedName });
    await expectViolation(insertSubmissionFile({ storedName, submissionId: v2.id }), '23505',
      'submission_files_stored_name_key');
  });

  test('UUID olmayan stored_name reddedilir', async () => {
    await expect(insertSubmissionFile({ storedName: '../../etc/passwd' })).rejects.toMatchObject({ code: '22P02' });
  });

  test('boş orijinal ad reddedilir', async () => {
    await expectViolation(insertSubmissionFile({ originalName: '  ' }), '23514', 'submission_files_original_name_check');
  });

  test.each(['PDF', '.pdf', ''])('geçersiz uzantı reddedilir: %p', async (ext) => {
    await expectViolation(insertSubmissionFile({ ext }), '23514', 'submission_files_ext_check');
  });

  test('0 baytlık dosya satırı reddedilir', async () => {
    await expectViolation(insertSubmissionFile({ sizeBytes: 0 }), '23514', 'submission_files_size_check');
  });

  test('geçersiz checksum reddedilir', async () => {
    await expectViolation(insertSubmissionFile({ checksum: 'abc' }), '23514', 'submission_files_checksum_check');
  });

  test('var olmayan teslime dosya eklenemez', async () => {
    await expectViolation(insertSubmissionFile({ submissionId: 999999 }), '23503', 'submission_files_submission_id_fkey');
  });
});

describe('assignment_files', () => {
  test('bir ödeve birden fazla yönerge dosyası eklenebilir', async () => {
    await insertAssignmentFile({ originalName: 'yonerge.pdf' });
    await insertAssignmentFile({ originalName: 'sablon.docx', ext: 'docx' });
    const { rowCount } = await client.query('SELECT 1 FROM assignment_files WHERE assignment_id = $1', [assignment.id]);
    expect(rowCount).toBe(2);
  });

  test('ödev silinince yönerge dosyası satırları da silinir', async () => {
    await client.query('DELETE FROM submissions WHERE id = $1', [submission.id]);
    await insertAssignmentFile();
    await client.query('DELETE FROM assignments WHERE id = $1', [assignment.id]);
    const { rowCount } = await client.query('SELECT 1 FROM assignment_files');
    expect(rowCount).toBe(0);
  });

  test('dosya yüklemiş kullanıcı silinemez', async () => {
    const { rows: [admin] } = await client.query(
      `INSERT INTO users (email, full_name, password_hash, role)
       VALUES ('admin@files-schema.test', 'Admin', 'h', 'admin') RETURNING *`);
    await insertAssignmentFile({ uploadedBy: admin.id });
    await expectViolation(client.query('DELETE FROM users WHERE id = $1', [admin.id]), '23503',
      'assignment_files_uploaded_by_fkey');
  });
});
