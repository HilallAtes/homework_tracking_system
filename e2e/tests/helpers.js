// Seed hesapları (db/seed/01-users-courses.js). Şifre SEED_PASSWORD, varsayılan gizli1234.
const PASSWORD = process.env.SEED_PASSWORD || 'gizli1234';

const ACCOUNTS = {
  admin: 'admin@ogr.edu.tr',
  instructor: 'ayse.demir@ogr.edu.tr', // CEN317'nin eğitmeni
  otherInstructor: 'mehmet.kaya@ogr.edu.tr', // CEN304'ün eğitmeni
  studentA: 'ali.yilmaz@ogr.edu.tr', // CEN317 + CEN304
  studentB: 'can.oz@ogr.edu.tr', // CEN317 + CEN304
  studentC: 'elif.sahin@ogr.edu.tr', // yalnızca CEN317
};

// Giriş yapar, { token, user, headers } döner
async function login(request, who) {
  const email = ACCOUNTS[who] || who;
  const res = await request.post('/api/auth/login', { data: { email, password: PASSWORD } });
  if (!res.ok()) throw new Error(`${email} giriş yapamadı: ${res.status()} ${await res.text()}`);
  const body = await res.json();
  return { ...body, headers: { Authorization: `Bearer ${body.token}` } };
}

// Senaryolar seed derslerini değiştirmesin diye her senaryo kendi dersini açar:
// eğitmen dersi oluşturur, verilen öğrenciler katılma koduyla kaydolur.
// Not: studentA seed derslerinin listesi scenarios.api.spec.js'te kontrol edildiği için
// burada kullanılmaz.
async function createCourse(request, instructorHeaders, students = []) {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
  const res = await request.post('/api/courses', {
    headers: instructorHeaders,
    data: { code: `E2E-${suffix}`, name: `Uçtan uca ${suffix}`, term: '2026 Güz' },
  });
  if (res.status() !== 201) throw new Error(`ders açılamadı: ${res.status()} ${await res.text()}`);
  const { course } = await res.json();
  for (const s of students) {
    const join = await request.post('/api/courses/join', { headers: s.headers, data: { joinCode: course.joinCode } });
    if (join.status() !== 201) throw new Error(`derse katılınamadı: ${join.status()} ${await join.text()}`);
  }
  return course;
}

// Sunucu saati (GET /api/time). Deadline kararı sunucu saatine göre verildiği için
// teslim tarihleri buna göre seçilir; test makinesinin saati kayık olabilir.
async function serverNow(request, headers) {
  const res = await request.get('/api/time', { headers });
  const body = await res.json();
  return new Date(body.now);
}

// Taslak ödev açar ve yayına alır. dueAt verilmezse sunucu saatinden 7 gün sonrası.
async function createPublishedAssignment(request, instructorHeaders, courseId, overrides = {}) {
  const dueAt = overrides.dueAt || new Date((await serverNow(request, instructorHeaders)).getTime() + 7 * 24 * 3600 * 1000);
  const res = await request.post(`/api/courses/${courseId}/assignments`, {
    headers: instructorHeaders,
    data: {
      title: 'Uçtan uca ödev',
      description: '',
      weight: 100,
      maxPoints: 100,
      allowedExtensions: ['pdf', 'docx'],
      maxFileSizeBytes: 10 * 1024,
      latePolicy: 'closed',
      lateWindowHours: 0,
      latePenaltyPercent: 0,
      missingCountsAsZero: false,
      ...overrides,
      dueAt: new Date(dueAt).toISOString(),
    },
  });
  if (res.status() !== 201) throw new Error(`ödev açılamadı: ${res.status()} ${await res.text()}`);
  const { assignment } = await res.json();
  const pub = await request.post(`/api/assignments/${assignment.id}/publish`, { headers: instructorHeaders });
  if (pub.status() !== 200) throw new Error(`ödev yayınlanamadı: ${pub.status()} ${await pub.text()}`);
  return (await pub.json()).assignment;
}

const KB = 1024;
// Geçerli bir PDF imzasıyla başlayan, istenen boyutta içerik
const pdfOfSize = (size) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(Math.max(0, size - 9), 0x20)]);
const PDF = pdfOfSize(2 * KB);
// Windows çalıştırılabilir dosyası imzası (MZ)
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(KB, 0)]);

function upload(request, headers, assignmentId, buffer, name, mimeType = 'application/octet-stream') {
  return request.post(`/api/assignments/${assignmentId}/submissions`, {
    headers,
    multipart: { file: { name, mimeType, buffer } },
  });
}

module.exports = {
  ACCOUNTS, PASSWORD, KB, PDF, EXE, login, createCourse, createPublishedAssignment, serverNow, pdfOfSize, upload,
};
