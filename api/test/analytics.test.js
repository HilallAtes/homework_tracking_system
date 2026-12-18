// Not istatistikleri ve benzerlik kontrolü: GET /api/assignments/:id/grade-stats ve /similarity.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Depo ilk kullanımda oluşturulur; app'ten önce ayarlamak yeterli
const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'analytics-test-'));
process.env.STORAGE_DIR = STORAGE;

const request = require('supertest');
const JSZip = require('jszip');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const { getFileStore } = require('../src/files');
const { summarize } = require('../src/services/gradeStats');
const { compareAll, tokenize, extractText, levelOf } = require('../src/services/similarity');
const { makePdf } = require('./helpers/makePdf');

const DOMAIN = '@analytics-test.local';
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

const ESSAY = 'Veri yapıları dersinde bağlı listeler dizilere göre ekleme ve silme işlemlerinde daha esnektir '
  + 'çünkü elemanlar bellekte ardışık durmak zorunda değildir ve her düğüm bir sonrakini gösteren '
  + 'bir işaretçi taşır bu sayede listenin ortasına eleman eklemek sabit zamanda yapılabilir';
const OTHER = 'Sıralama algoritmaları arasında hızlı sıralama ortalama durumda n log n karmaşıklığa sahiptir '
  + 'fakat en kötü durumda karesel zamana düşebilir birleştirme sıralaması ise her durumda kararlı '
  + 'davranır ve ek bellek kullanır yığın sıralaması yerinde çalışır ama kararlı değildir';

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

async function createUser(name, role = 'student') {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, 'h', $3) RETURNING id, email, full_name, role, is_active, created_at`,
    [`${name}${DOMAIN}`, name, role],
  );
  return { ...row, token: signToken(row).token };
}

const as = (u) => ({ Authorization: `Bearer ${u.token}` });

let hoca; let hoca2; let students; let courseId; let assignmentId;

// Öğrenci için teslim + dosya (+ isteğe bağlı not) oluşturur
async function submit(student, { content, ext = 'txt', points, penalty = 0, version = 1 } = {}) {
  const { rows: [s] } = await pool.query(
    'INSERT INTO submissions (assignment_id, student_id, version) VALUES ($1, $2, $3) RETURNING id',
    [assignmentId, student.id, version],
  );
  if (content !== undefined) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const storedName = crypto.randomUUID();
    fs.writeFileSync(getFileStore().pathOf('submissions', storedName), buf);
    await pool.query(
      `INSERT INTO submission_files (submission_id, stored_name, original_name, ext, size_bytes, checksum_sha256)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [s.id, storedName, `odev.${ext}`, ext, buf.length, sha256(buf)],
    );
  }
  if (points !== undefined) {
    await pool.query(
      'INSERT INTO grades (submission_id, points, late_penalty_applied, graded_by) VALUES ($1, $2, $3, $4)',
      [s.id, points, penalty, hoca.id],
    );
  }
  return s.id;
}

beforeEach(async () => {
  await cleanup();
  hoca = await createUser('hoca', 'instructor');
  hoca2 = await createUser('hoca2', 'instructor');
  students = [];
  for (const n of ['ali', 'banu', 'cem', 'derya']) students.push(await createUser(n));
  const { rows: [c] } = await pool.query(
    `INSERT INTO courses (code, name, term, instructor_id, join_code)
     VALUES ('AN101', 'Analiz dersi', '2026 Güz', $1, 'AN101XXX') RETURNING id`,
    [hoca.id],
  );
  courseId = c.id;
  for (const s of students) {
    await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2)', [courseId, s.id]);
  }
  const { rows: [a] } = await pool.query(
    `INSERT INTO assignments (course_id, title, due_at, max_points, is_published, allowed_extensions)
     VALUES ($1, 'Ödev 1', now() - interval '1 day', 50, TRUE, '{txt,pdf,docx,zip,png}') RETURNING id`,
    [courseId],
  );
  assignmentId = a.id;
});

afterAll(async () => {
  await cleanup();
  await pool.end();
  fs.rmSync(STORAGE, { recursive: true, force: true });
});

describe('summarize', () => {
  test('ortalama, medyan, en düşük/yüksek ve standart sapma', () => {
    expect(summarize([])).toEqual({ mean: null, median: null, min: null, max: null, stdDev: null });
    expect(summarize([2, 4, 4, 4, 5, 5, 7, 9])).toEqual({ mean: 5, median: 4.5, min: 2, max: 9, stdDev: 2 });
    expect(summarize([10, 30, 20]).median).toBe(20);
  });
});

describe('GET /api/assignments/:id/grade-stats', () => {
  test('son sürümün ceza sonrası notuna göre istatistik ve yüzde dağılımı', async () => {
    const [ali, banu, cem] = students;
    await submit(ali, { points: 10, version: 1 });
    await submit(ali, { points: 45, version: 2 }); // son sürüm sayılır → %90
    await submit(banu, { points: 30, penalty: 5 }); // 25 → %50
    await submit(cem); // notlanmamış teslim
    // derya teslim etmedi

    const res = await request(app).get(`/api/assignments/${assignmentId}/grade-stats`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      assignmentId,
      maxPoints: 50,
      studentCount: 4,
      submittedCount: 3,
      gradedCount: 2,
      points: { mean: 35, median: 35, min: 25, max: 45, stdDev: 10 },
      percent: { mean: 70, min: 50, max: 90 },
    });
    expect(res.body.distribution).toHaveLength(10);
    expect(res.body.distribution[5]).toEqual({ min: 50, max: 60, count: 1 });
    expect(res.body.distribution[9]).toEqual({ min: 90, max: 100, count: 1 });
  });

  test('notu olmayan ödevde istatistikler null, dağılım sıfır', async () => {
    const res = await request(app).get(`/api/assignments/${assignmentId}/grade-stats`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.gradedCount).toBe(0);
    expect(res.body.points.mean).toBeNull();
    expect(res.body.distribution.every((b) => b.count === 0)).toBe(true);
  });

  test('başka eğitmen 403, öğrenci 403, oturumsuz 401', async () => {
    const url = `/api/assignments/${assignmentId}/grade-stats`;
    expect((await request(app).get(url).set(as(hoca2))).status).toBe(403);
    expect((await request(app).get(url).set(as(students[0]))).status).toBe(403);
    expect((await request(app).get(url)).status).toBe(401);
  });
});

describe('GET /api/courses/:id/stats ödev ortalaması', () => {
  test('ödev başına notlanan sayısı ve yüzde ortalaması', async () => {
    await submit(students[0], { points: 40 });
    await submit(students[1], { points: 20 });
    const res = await request(app).get(`/api/courses/${courseId}/stats`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.assignments[0]).toMatchObject({ gradedCount: 2, averagePercent: 60 });
  });
});

describe('benzerlik hesabı (birim)', () => {
  test('tokenize Türkçe büyük/küçük harf ve noktalamayı normalleştirir', () => {
    expect(tokenize('IŞIK, İğne! ışık')).toEqual(['ışık', 'iğne', 'ışık']);
  });

  test('aynı metin 1, ilgisiz metin 0, kısmi kopya yüksek kapsama', () => {
    const { pairs } = compareAll([
      { key: 1, checksum: 'a', text: ESSAY },
      { key: 2, checksum: 'b', text: ESSAY.toLocaleUpperCase('tr-TR').replace(/ /g, '  ') },
      { key: 3, checksum: 'c', text: OTHER },
      { key: 4, checksum: 'd', text: `${OTHER} ${ESSAY}` },
    ], { threshold: 0.05 });
    const pair = (a, b) => pairs.find((p) => p.a === a && p.b === b);
    expect(pair(1, 2)).toMatchObject({ similarity: 1, exactCopy: false, level: 'high' });
    expect(pair(1, 3)).toBeUndefined();
    expect(pair(1, 4).containment).toBe(1);
    expect(pair(1, 4).level).toBe('high');
    expect(pair(1, 4).sharedPhrases[0]).toContain('bağlı listeler');
  });

  test('eşik altı çiftler dönmez; çok kısa metin işaretlenir', () => {
    const { pairs, tooShort } = compareAll([
      { key: 1, checksum: 'a', text: ESSAY },
      { key: 2, checksum: 'b', text: OTHER },
      { key: 3, checksum: 'c', text: 'kısa metin' },
    ]);
    expect(pairs).toEqual([]);
    expect([...tooShort]).toEqual([3]);
  });

  test('levelOf eşikleri', () => {
    expect(levelOf({ similarity: 0.1, containment: 0.1, exactCopy: true })).toBe('high');
    expect(levelOf({ similarity: 0.3, containment: 0.4, exactCopy: false })).toBe('medium');
    expect(levelOf({ similarity: 0.1, containment: 0.2, exactCopy: false })).toBe('low');
  });

  test('pdf, docx ve zip dosyalarından metin çıkarır', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extract-'));
    const pdfPath = path.join(dir, 'a');
    fs.writeFileSync(pdfPath, makePdf('Merhaba dunya bu bir pdf metnidir'));
    expect(await extractText(pdfPath, 'pdf')).toContain('Merhaba dunya bu bir pdf metnidir');

    const docx = new JSZip();
    docx.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Birinci &amp; paragraf</w:t></w:r></w:p></w:body></w:document>');
    const docxPath = path.join(dir, 'b');
    fs.writeFileSync(docxPath, await docx.generateAsync({ type: 'nodebuffer' }));
    expect(await extractText(docxPath, 'docx')).toContain('Birinci & paragraf');

    const zip = new JSZip();
    zip.file('src/main.py', 'print("merhaba")');
    zip.file('node_modules/x/index.js', 'gizli');
    zip.file('resim.png', 'ikili');
    const zipPath = path.join(dir, 'c');
    fs.writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer' }));
    const zipText = await extractText(zipPath, 'zip');
    expect(zipText).toContain('print("merhaba")');
    expect(zipText).not.toContain('gizli');
    expect(zipText).not.toContain('ikili');

    const pngPath = path.join(dir, 'd');
    fs.writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(await extractText(pngPath, 'png')).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('GET /api/assignments/:id/similarity', () => {
  test('benzer teslimleri, birebir kopyaları ve atlananları raporlar', async () => {
    const [ali, banu, cem, derya] = students;
    await submit(ali, { content: makePdf(ESSAY), ext: 'pdf', version: 1 });
    await submit(ali, { content: ESSAY, version: 2 }); // son sürüm (txt) karşılaştırılır
    await submit(banu, { content: `Giriş: ${ESSAY}. Sonuç.` });
    await submit(cem, { content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), ext: 'png' });
    await submit(derya, { content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), ext: 'png' });

    const res = await request(app).get(`/api/assignments/${assignmentId}/similarity`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ assignmentId, threshold: 0.2, submissionCount: 4, analyzedCount: 2 });

    // Birebir kopya en üstte
    const [first, second] = res.body.pairs;
    expect(first.exactCopy).toBe(true);
    expect(first.students.map((s) => s.student.fullName).sort()).toEqual(['cem', 'derya']);
    expect(second.exactCopy).toBe(false);
    expect(second.students.map((s) => s.student.fullName)).toEqual(['ali', 'banu']);
    expect(second.students[0]).toMatchObject({ version: 2, fileName: 'odev.txt' });
    expect(second.similarity).toBeGreaterThan(0.8);
    expect(second.level).toBe('high');
    expect(res.body.pairs).toHaveLength(2);

    expect(res.body.skipped.map((s) => s.reason)).toEqual(['UNSUPPORTED_TYPE', 'UNSUPPORTED_TYPE']);
  });

  test('pdf teslimleri karşılaştırılır', async () => {
    await submit(students[0], { content: makePdf(ESSAY), ext: 'pdf' });
    await submit(students[1], { content: makePdf(ESSAY.replace('esnektir', 'kullanışlıdır')), ext: 'pdf' });
    await submit(students[2], { content: makePdf(OTHER), ext: 'pdf' });
    const res = await request(app).get(`/api/assignments/${assignmentId}/similarity`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.skipped).toEqual([]);
    expect(res.body.analyzedCount).toBe(3);
    expect(res.body.pairs).toHaveLength(1);
    expect(res.body.pairs[0].similarity).toBeGreaterThan(0.5);
  });

  test('bozuk dosya atlanır, istek düşmez', async () => {
    await submit(students[0], { content: Buffer.from('%PDF-bozuk'), ext: 'pdf' });
    await submit(students[1], { content: ESSAY });
    const res = await request(app).get(`/api/assignments/${assignmentId}/similarity`).set(as(hoca));
    expect(res.status).toBe(200);
    expect(res.body.skipped).toEqual([expect.objectContaining({ reason: 'EXTRACTION_FAILED' })]);
  });

  test('eşik doğrulanır', async () => {
    const url = `/api/assignments/${assignmentId}/similarity`;
    expect((await request(app).get(`${url}?threshold=2`).set(as(hoca))).status).toBe(400);
    expect((await request(app).get(`${url}?threshold=abc`).set(as(hoca))).status).toBe(400);
    const ok = await request(app).get(`${url}?threshold=0.5`).set(as(hoca));
    expect(ok.status).toBe(200);
    expect(ok.body.threshold).toBe(0.5);
  });

  test('yalnızca dersin eğitmeni erişir', async () => {
    const url = `/api/assignments/${assignmentId}/similarity`;
    expect((await request(app).get(url).set(as(hoca2))).status).toBe(403);
    expect((await request(app).get(url).set(as(students[0]))).status).toBe(403);
    expect((await request(app).get('/api/assignments/999999/similarity').set(as(hoca))).status).toBe(404);
  });
});
