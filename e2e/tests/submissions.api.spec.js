// docs/is-bolumu.pdf §3.5 — teslim, not ve ortalama senaryoları (1–7, 9). Numara PDF'teki
// tabloyla aynı. Her senaryo kendi dersini ve ödevini açar; seed verisine dokunmaz.
// Yükleme alanının arayüzde kapanması (senaryo 6'nın ikinci yarısı) web/ gelince
// ui projesinde test edilecek (#2, #15).
const { test, expect } = require('@playwright/test');
const {
  KB, PDF, EXE, login, createCourse, createPublishedAssignment, serverNow, pdfOfSize, upload,
} = require('./helpers');

let instructor;
let studentB;
let studentC;

test.beforeAll(async ({ request }) => {
  instructor = await login(request, 'instructor');
  studentB = await login(request, 'studentB');
  studentC = await login(request, 'studentC');
});

async function setup(request, overrides) {
  const course = await createCourse(request, instructor.headers, [studentB, studentC]);
  const assignment = await createPublishedAssignment(request, instructor.headers, course.id, overrides);
  return { course, assignment };
}

// Not hemen geri verilir (returnNow); taslak notu öğrenci karnesinde görmez (#84).
async function grade(request, submissionId, points) {
  return request.put(`/api/submissions/${submissionId}/grade`, { headers: instructor.headers, data: { points, returnNow: true } });
}

async function myAverage(request, courseId, student) {
  const res = await request.get(`/api/courses/${courseId}/my-average`, { headers: student.headers });
  expect(res.status()).toBe(200);
  return res.json();
}

test('1 — eğitmen ödev açar → öğrenci geçerli PDF yükler → eğitmen 80 verir → karnede ortalama 80', async ({ request }) => {
  const { course, assignment } = await setup(request);

  const up = await upload(request, studentB.headers, assignment.id, PDF, 'Ödev 1 — Can.pdf', 'application/pdf');
  expect(up.status()).toBe(201);
  const { submission } = await up.json();
  expect(submission).toMatchObject({ assignmentId: assignment.id, version: 1, isLate: false });
  expect(submission.file).toMatchObject({ originalName: 'Ödev 1 — Can.pdf', sizeBytes: PDF.length });

  // Eğitmen teslimi listede görür ve indirebilir
  const list = await request.get(`/api/assignments/${assignment.id}/submissions`, { headers: instructor.headers });
  const row = (await list.json()).items.find((i) => i.latestSubmission && i.latestSubmission.id === submission.id);
  expect(row.status).toBe('submitted');
  const dl = await request.get(`/api/files/submissions/${submission.file.id}`, { headers: instructor.headers });
  expect(dl.status()).toBe(200);
  expect((await dl.body()).equals(PDF)).toBe(true);

  const g = await grade(request, submission.id, 80);
  expect(g.status()).toBe(201);

  const report = await myAverage(request, course.id, studentB);
  expect(report.average).toBe(80);
  expect(report.items).toHaveLength(1);
  expect(report.items[0].grade).toMatchObject({ points: 80, finalPoints: 80 });
});

test('2 — izinsiz uzantı (.txt) → 415 ve anlaşılır mesaj', async ({ request }) => {
  const { assignment } = await setup(request);
  const res = await upload(request, studentB.headers, assignment.id, Buffer.from('notlarım\n'), 'notlar.txt', 'text/plain');
  expect(res.status()).toBe(415);
  const { error } = await res.json();
  expect(error.code).toBe('UNSUPPORTED_FILE_TYPE');
  expect(error.message).toMatch(/pdf/);
});

test('3 — uzantısı .pdf yapılmış .exe → 415, içerik uyuşmuyor', async ({ request }) => {
  const { assignment } = await setup(request);
  const res = await upload(request, studentB.headers, assignment.id, EXE, 'odev.pdf', 'application/pdf');
  expect(res.status()).toBe(415);
  const { error } = await res.json();
  expect(error.code).toBe('UNSUPPORTED_FILE_TYPE');
  expect(error.message).toMatch(/uyuşmuyor/);
});

test('4 — limitin 1 KB üstündeki dosya → 413, teslim kaydı oluşmaz', async ({ request }) => {
  const { assignment } = await setup(request, { maxFileSizeBytes: 10 * KB });
  const res = await upload(request, studentB.headers, assignment.id, pdfOfSize(11 * KB), 'buyuk.pdf', 'application/pdf');
  expect(res.status()).toBe(413);
  const { error } = await res.json();
  expect(error.code).toBe('FILE_TOO_LARGE');
  expect(error.message).toBe('Dosya en fazla 10 KB olabilir');

  // Diskte yarım dosya kalmadığı API testlerinde (api/test/submission-upload.test.js) doğrulanıyor;
  // buradan görülebilen: teslim geçmişinde kayıt yok
  const history = await request.get(`/api/assignments/${assignment.id}/my-submissions`, { headers: studentB.headers });
  expect((await history.json()).items).toHaveLength(0);
});

test('5 — 0 baytlık dosya → 400 EMPTY_FILE', async ({ request }) => {
  const { assignment } = await setup(request);
  const res = await upload(request, studentB.headers, assignment.id, Buffer.alloc(0), 'bos.pdf', 'application/pdf');
  expect(res.status()).toBe(400);
  expect((await res.json()).error.code).toBe('EMPTY_FILE');
});

test('6 — süresi dolmuş ödeve yükleme → 403 DEADLINE_PASSED', async ({ request }) => {
  // Geçmiş tarihli ödev açılamadığı ve yayınlanamadığı için birkaç saniye sonra dolan bir ödev açılır
  const now = await serverNow(request, instructor.headers);
  const dueAt = new Date(now.getTime() + 4000);
  const { assignment } = await setup(request, { dueAt });

  // Süre dolmadan önce teslim kabul edilir
  expect((await upload(request, studentB.headers, assignment.id, PDF, 'erken.pdf', 'application/pdf')).status()).toBe(201);

  const wait = dueAt.getTime() - (await serverNow(request, instructor.headers)).getTime() + 1500;
  await new Promise((r) => setTimeout(r, Math.max(0, wait)));

  const res = await upload(request, studentC.headers, assignment.id, PDF, 'gec.pdf', 'application/pdf');
  expect(res.status()).toBe(403);
  const { error } = await res.json();
  expect(error.code).toBe('DEADLINE_PASSED');
  expect(error.message).toBe('Teslim süresi doldu');

  const detail = await request.get(`/api/assignments/${assignment.id}`, { headers: studentC.headers });
  expect((await detail.json()).assignment.myStatus).toBe('missing');
});

test("7 — öğrenci B, öğrenci A'nın dosya id'siyle indirme dener → 403", async ({ request }) => {
  const { assignment } = await setup(request);
  const up = await upload(request, studentB.headers, assignment.id, PDF, 'can.pdf', 'application/pdf');
  expect(up.status()).toBe(201);
  const fileId = (await up.json()).submission.file.id;

  // Sahibi indirebilir
  expect((await request.get(`/api/files/submissions/${fileId}`, { headers: studentB.headers })).status()).toBe(200);
  // Aynı dersteki başka öğrenci indiremez
  const res = await request.get(`/api/files/submissions/${fileId}`, { headers: studentC.headers });
  expect(res.status()).toBe(403);
  expect((await res.json()).error.code).toBe('FORBIDDEN');
  // Başka dersin eğitmeni de indiremez
  const other = await login(request, 'otherInstructor');
  expect((await request.get(`/api/files/submissions/${fileId}`, { headers: other.headers })).status()).toBe(403);
  // Token olmadan 401
  expect((await request.get(`/api/files/submissions/${fileId}`)).status()).toBe(401);
});

test('9 — not 60 → 90 güncellenir, karnedeki ortalama aynı yenilemede değişir', async ({ request }) => {
  const { course, assignment } = await setup(request);
  const up = await upload(request, studentB.headers, assignment.id, PDF, 'odev.pdf', 'application/pdf');
  const submissionId = (await up.json()).submission.id;

  expect((await grade(request, submissionId, 60)).status()).toBe(201);
  expect((await myAverage(request, course.id, studentB)).average).toBe(60);

  const g = await grade(request, submissionId, 90);
  expect(g.status()).toBe(200);
  expect((await g.json()).previousPoints).toBe(60);

  // Ortalama saklanmaz: bir sonraki istekte yeni değer gelir
  const report = await myAverage(request, course.id, studentB);
  expect(report.average).toBe(90);
  expect(report.items[0].grade.points).toBe(90);
});
