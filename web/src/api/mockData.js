// Backend kapalıyken / ulaşılamazken kullanılan, bellek içi sahte veri katmanı.
// Gerçek API ile aynı veri şekillerini döndürür.

const H = 3600e3;
const D = 24 * H;
const T0 = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const delay = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const clone = (o) => JSON.parse(JSON.stringify(o));
const round1 = (n) => Math.round(n * 10) / 10;

export const mockError = (status, message) => {
  const e = new Error(message);
  e.response = { status, data: { message } };
  e.userMessage = message;
  return e;
};

const db = {
  users: [
    { id: 1, name: 'Admin Kullanıcı', email: 'admin@school.edu', password: 'admin123', role: 'admin' },
    { id: 2, name: 'Dr. Ayşe Yılmaz', email: 'teacher@school.edu', password: 'teacher123', role: 'teacher' },
    { id: 3, name: 'Mehmet Demir', email: 'student@school.edu', password: 'student123', role: 'student' },
    { id: 4, name: 'Elif Kaya', email: 'elif@school.edu', password: 'student123', role: 'student' },
    { id: 5, name: 'Can Öztürk', email: 'can@school.edu', password: 'student123', role: 'student' },
  ],
  courses: [
    { id: 1, name: 'Web Programlama', code: 'WEB101', description: 'HTML, CSS, JavaScript ve React ile modern web geliştirme.', teacherId: 2, studentIds: [3, 4, 5] },
    { id: 2, name: 'Veri Yapıları', code: 'DS201', description: 'Temel veri yapıları ve algoritmalar.', teacherId: 2, studentIds: [3, 4] },
    { id: 3, name: 'Veritabanı Sistemleri', code: 'DB301', description: 'İlişkisel modelleme ve SQL.', teacherId: 2, studentIds: [5] },
  ],
  assignments: [
    { id: 1, courseId: 1, title: 'React Todo Uygulaması', description: 'React ile CRUD yapan bir todo uygulaması geliştirin. Kaynak kodu .zip, raporu .pdf olarak yükleyin.', deadline: iso(T0 + 2 * D), allowedExtensions: ['.pdf', '.zip'], maxSizeMB: 10 },
    { id: 2, courseId: 1, title: 'CSS Layout Ödevi', description: 'Grid ve Flexbox ile responsive sayfa tasarımı.', deadline: iso(T0 - 1 * D), allowedExtensions: ['.zip', '.pdf'], maxSizeMB: 10 },
    { id: 3, courseId: 2, title: 'Bağlı Liste Uygulaması', description: 'Tek ve çift yönlü bağlı liste implementasyonu.', deadline: iso(T0 + 6 * H), allowedExtensions: ['.pdf', '.docx', '.zip'], maxSizeMB: 5 },
    { id: 4, courseId: 2, title: 'Ağaç Yapıları Raporu', description: 'İkili arama ağaçları üzerine kısa rapor.', deadline: iso(T0 - 5 * D), allowedExtensions: ['.pdf', '.docx'], maxSizeMB: 5 },
    { id: 5, courseId: 3, title: 'ER Diyagramı', description: 'Kütüphane sistemi için ER diyagramı çizin.', deadline: iso(T0 + 7 * D), allowedExtensions: ['.pdf', '.zip'], maxSizeMB: 10 },
    { id: 6, courseId: 1, title: 'HTML Temelleri', description: 'Semantik HTML ile kişisel sayfa.', deadline: iso(T0 - 20 * D), allowedExtensions: ['.zip'], maxSizeMB: 10 },
    { id: 7, courseId: 2, title: 'Dizi İşlemleri', description: 'Dizi algoritmaları problem seti.', deadline: iso(T0 - 12 * D), allowedExtensions: ['.pdf'], maxSizeMB: 5 },
  ],
  submissions: [
    { id: 1, assignmentId: 2, studentId: 3, fileName: 'css-layout.zip', fileSize: 1843200, submittedAt: iso(T0 - 2 * D), grade: 85, feedback: 'Grid kullanımı çok iyi, responsive kısım eksik.', gradedAt: iso(T0 - 1 * D) },
    { id: 2, assignmentId: 2, studentId: 5, fileName: 'layout-can.zip', fileSize: 920000, submittedAt: iso(T0 - 30 * H), grade: null, feedback: '', gradedAt: null },
    { id: 3, assignmentId: 4, studentId: 3, fileName: 'agac-rapor.pdf', fileSize: 540000, submittedAt: iso(T0 - 6 * D), grade: 92, feedback: 'Çok kapsamlı rapor.', gradedAt: iso(T0 - 4 * D) },
    { id: 4, assignmentId: 4, studentId: 4, fileName: 'bst.pdf', fileSize: 410000, submittedAt: iso(T0 - 6 * D), grade: 74, feedback: 'Silme işlemi anlatımı eksik.', gradedAt: iso(T0 - 4 * D) },
    { id: 5, assignmentId: 1, studentId: 4, fileName: 'todo-elif.zip', fileSize: 2400000, submittedAt: iso(T0 - 3 * H), grade: null, feedback: '', gradedAt: null },
    { id: 6, assignmentId: 6, studentId: 3, fileName: 'html-sayfa.zip', fileSize: 300000, submittedAt: iso(T0 - 21 * D), grade: 78, feedback: 'Erişilebilirlik etiketleri eksik.', gradedAt: iso(T0 - 18 * D) },
    { id: 7, assignmentId: 7, studentId: 3, fileName: 'diziler.pdf', fileSize: 250000, submittedAt: iso(T0 - 13 * D), grade: 88, feedback: 'Temiz çözümler.', gradedAt: iso(T0 - 10 * D) },
    { id: 8, assignmentId: 6, studentId: 4, fileName: 'html-elif.zip', fileSize: 280000, submittedAt: iso(T0 - 21 * D), grade: 81, feedback: '', gradedAt: iso(T0 - 18 * D) },
  ],
  // Elif'e süresi dolmuş "CSS Layout Ödevi" için ek süre tanımlı (demo)
  extensions: [{ assignmentId: 2, studentId: 4, until: iso(T0 + 1 * D) }],
  seq: { user: 6, course: 4, assignment: 8, submission: 9 },
};

const pub = ({ password, ...u }) => u;

const me = () => {
  try {
    return JSON.parse(localStorage.getItem('hts_user'));
  } catch {
    return null;
  }
};

const requireUser = (...roles) => {
  const stored = me();
  const u = stored && db.users.find((x) => x.id === stored.id);
  if (!u) throw mockError(401, 'Oturum geçersiz. Lütfen tekrar giriş yapın.');
  if (roles.length && !roles.includes(u.role)) throw mockError(403, 'Bu işlem için yetkiniz yok.');
  return u;
};

const findAssignment = (id) => {
  const a = db.assignments.find((x) => x.id === Number(id));
  if (!a) throw mockError(404, 'Ödev bulunamadı.');
  return a;
};
const findCourse = (id) => db.courses.find((c) => c.id === id);
const extensionOf = (assignmentId, studentId) =>
  db.extensions.find((e) => e.assignmentId === Number(assignmentId) && e.studentId === studentId) || null;
const byDateDesc = (key) => (a, b) => new Date(b[key]) - new Date(a[key]);

const courseView = (c) => ({
  id: c.id,
  name: c.name,
  code: c.code,
  description: c.description,
  teacherId: c.teacherId,
  teacherName: db.users.find((u) => u.id === c.teacherId)?.name || '-',
  studentCount: c.studentIds.length,
  assignmentCount: db.assignments.filter((a) => a.courseId === c.id).length,
});

const distinctSubmitters = (assignmentId) =>
  new Set(db.submissions.filter((s) => s.assignmentId === assignmentId).map((s) => s.studentId)).size;

export const mockApi = {
  async login({ email, password }) {
    await delay();
    const u = db.users.find((x) => x.email.toLowerCase() === String(email).toLowerCase() && x.password === password);
    if (!u) throw mockError(400, 'E-posta veya şifre hatalı.');
    return { token: `mock-token-${u.id}`, user: pub(u) };
  },

  async register({ name, email, password, role }) {
    await delay();
    if (db.users.some((x) => x.email.toLowerCase() === String(email).toLowerCase())) {
      throw mockError(409, 'Bu e-posta adresi zaten kayıtlı.');
    }
    const safeRole = role === 'teacher' ? 'teacher' : 'student';
    const u = { id: db.seq.user++, name, email, password, role: safeRole };
    db.users.push(u);
    return { token: `mock-token-${u.id}`, user: pub(u) };
  },

  async getServerTime() {
    return { now: new Date().toISOString() };
  },

  async getCourses() {
    await delay();
    const u = requireUser();
    let list = db.courses;
    if (u.role === 'student') list = list.filter((c) => c.studentIds.includes(u.id));
    else if (u.role === 'teacher') list = list.filter((c) => c.teacherId === u.id);
    return clone(list.map(courseView));
  },

  async createCourse({ name, description }) {
    await delay();
    const u = requireUser('teacher');
    const prefix = String(name).normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase().padEnd(3, 'X');
    // Kod benzersiz olana kadar yeniden üret
    let code;
    do {
      code = `${prefix}${Math.floor(100 + Math.random() * 900)}`;
    } while (db.courses.some((c) => c.code === code));
    const course = {
      id: db.seq.course++,
      name,
      description: description || '',
      code,
      teacherId: u.id,
      studentIds: [],
    };
    db.courses.push(course);
    return clone(courseView(course));
  },

  async deleteCourse(id) {
    await delay(200);
    const u = requireUser('teacher', 'admin');
    const course = findCourse(Number(id));
    if (!course) throw mockError(404, 'Ders bulunamadı.');
    if (u.role === 'teacher' && course.teacherId !== u.id) {
      throw mockError(403, 'Sadece kendi derslerinizi silebilirsiniz.');
    }
    const assignmentIds = db.assignments.filter((a) => a.courseId === course.id).map((a) => a.id);
    db.assignments = db.assignments.filter((a) => a.courseId !== course.id);
    db.submissions = db.submissions.filter((s) => !assignmentIds.includes(s.assignmentId));
    db.extensions = db.extensions.filter((e) => !assignmentIds.includes(e.assignmentId));
    db.courses = db.courses.filter((c) => c.id !== course.id);
    return { id: course.id };
  },

  async joinCourse(code) {
    await delay();
    const u = requireUser('student');
    const c = db.courses.find((x) => x.code.toLowerCase() === String(code).trim().toLowerCase());
    if (!c) throw mockError(404, 'Bu koda ait bir ders bulunamadı.');
    if (c.studentIds.includes(u.id)) throw mockError(409, 'Bu derse zaten kayıtlısınız.');
    c.studentIds.push(u.id);
    return clone(courseView(c));
  },

  async getCourseAssignments(courseId) {
    await delay();
    const u = requireUser();
    const list = db.assignments
      .filter((a) => a.courseId === Number(courseId))
      .sort(byDateDesc('deadline'))
      .map((a) => {
        const mine =
          u.role === 'student'
            ? db.submissions.filter((s) => s.assignmentId === a.id && s.studentId === u.id).sort(byDateDesc('submittedAt'))[0]
            : null;
        return {
          ...a,
          submittedCount: distinctSubmitters(a.id),
          mySubmission: mine ? { id: mine.id, grade: mine.grade, submittedAt: mine.submittedAt } : null,
        };
      });
    return clone(list);
  },

  async createAssignment(courseId, payload) {
    await delay();
    const u = requireUser('teacher');
    const course = findCourse(Number(courseId));
    if (!course || course.teacherId !== u.id) throw mockError(403, 'Bu derse ödev ekleyemezsiniz.');
    const a = {
      id: db.seq.assignment++,
      courseId: course.id,
      title: payload.title,
      description: payload.description || '',
      deadline: new Date(payload.deadline).toISOString(),
      allowedExtensions: payload.allowedExtensions,
      maxSizeMB: Number(payload.maxSizeMB),
    };
    db.assignments.push(a);
    return clone(a);
  },

  async getAssignment(id) {
    await delay();
    const u = requireUser('student');
    const a = findAssignment(id);
    const c = findCourse(a.courseId);
    if (!c.studentIds.includes(u.id)) throw mockError(403, 'Bu ödeve erişim yetkiniz yok.');
    const ext = extensionOf(a.id, u.id);
    const submissions = db.submissions
      .filter((s) => s.assignmentId === a.id && s.studentId === u.id)
      .sort(byDateDesc('submittedAt'));
    return clone({
      assignment: a,
      course: { id: c.id, name: c.name },
      extensionUntil: ext ? ext.until : null,
      submissions,
      serverTime: new Date().toISOString(),
    });
  },

  async submitAssignment(id, file, onProgress) {
    const u = requireUser('student');
    const a = findAssignment(id);
    const c = findCourse(a.courseId);
    if (!c.studentIds.includes(u.id)) throw mockError(403, 'Bu ödeve teslim yetkiniz yok.');
    await delay(150);

    const ext = `.${String(file.name).split('.').pop().toLowerCase()}`;
    if (!a.allowedExtensions.includes(ext)) {
      throw mockError(415, `Desteklenmeyen dosya türü. İzin verilenler: ${a.allowedExtensions.join(', ')}`);
    }
    if (file.size > a.maxSizeMB * 1024 * 1024) {
      throw mockError(413, `Dosya çok büyük. Maksimum ${a.maxSizeMB} MB yükleyebilirsiniz.`);
    }
    const extension = extensionOf(a.id, u.id);
    const effective = Math.max(new Date(a.deadline).getTime(), extension ? new Date(extension.until).getTime() : 0);
    if (Date.now() > effective) throw mockError(403, 'Teslim süresi doldu.');

    for (let p = 0; p <= 100; p += 10) {
      onProgress?.(p);
      await delay(130);
    }
    const s = {
      id: db.seq.submission++,
      assignmentId: a.id,
      studentId: u.id,
      fileName: file.name,
      fileSize: file.size,
      submittedAt: new Date().toISOString(),
      grade: null,
      feedback: '',
      gradedAt: null,
    };
    db.submissions.push(s);
    return clone(s);
  },

  async getTeacherAssignments() {
    await delay();
    const u = requireUser('teacher');
    const myCourses = db.courses.filter((c) => c.teacherId === u.id);
    const list = db.assignments
      .filter((a) => myCourses.some((c) => c.id === a.courseId))
      .sort(byDateDesc('deadline'))
      .map((a) => {
        const c = findCourse(a.courseId);
        return {
          ...a,
          courseName: c.name,
          totalStudents: c.studentIds.length,
          submittedCount: distinctSubmitters(a.id),
          pendingGrading: db.submissions.filter((s) => s.assignmentId === a.id && s.grade == null).length,
        };
      });
    return clone(list);
  },

  async getAssignmentSubmissions(id) {
    await delay();
    const u = requireUser('teacher');
    const a = findAssignment(id);
    const c = findCourse(a.courseId);
    if (c.teacherId !== u.id) throw mockError(403, 'Bu ödevin öğretmeni değilsiniz.');
    const rows = db.users
      .filter((x) => c.studentIds.includes(x.id))
      .map((s) => {
        const subs = db.submissions
          .filter((x) => x.assignmentId === a.id && x.studentId === s.id)
          .sort(byDateDesc('submittedAt'));
        const ext = extensionOf(a.id, s.id);
        return {
          studentId: s.id,
          studentName: s.name,
          studentEmail: s.email,
          submission: subs[0] || null,
          submissionCount: subs.length,
          extensionUntil: ext ? ext.until : null,
        };
      });
    return clone({
      assignment: a,
      course: { id: c.id, name: c.name },
      rows,
      serverTime: new Date().toISOString(),
    });
  },

  async gradeSubmission(id, { grade, feedback }) {
    await delay(200);
    const u = requireUser('teacher');
    const s = db.submissions.find((x) => x.id === Number(id));
    if (!s) throw mockError(404, 'Teslim bulunamadı.');
    const course = findCourse(findAssignment(s.assignmentId).courseId);
    if (course.teacherId !== u.id) throw mockError(403, 'Bu teslimi notlandıramazsınız.');
    const g = Number(grade);
    if (Number.isNaN(g) || g < 0 || g > 100) throw mockError(400, 'Not 0 ile 100 arasında olmalıdır.');
    s.grade = g;
    s.feedback = feedback || '';
    s.gradedAt = new Date().toISOString();
    return clone(s);
  },

  async setExtension(assignmentId, studentId, until) {
    await delay(200);
    const u = requireUser('teacher');
    const a = findAssignment(assignmentId);
    if (findCourse(a.courseId).teacherId !== u.id) throw mockError(403, 'Bu ödev için ek süre tanıyamazsınız.');
    db.extensions = db.extensions.filter((e) => !(e.assignmentId === a.id && e.studentId === Number(studentId)));
    if (until) db.extensions.push({ assignmentId: a.id, studentId: Number(studentId), until });
    return { assignmentId: a.id, studentId: Number(studentId), until: until || null };
  },

  async getUsers() {
    await delay();
    requireUser('admin');
    return clone(db.users.map(pub));
  },

  async updateUserRole(id, role) {
    await delay(200);
    const admin = requireUser('admin');
    if (!['student', 'teacher', 'admin'].includes(role)) throw mockError(400, 'Geçersiz rol.');
    if (admin.id === Number(id)) throw mockError(400, 'Kendi rolünüzü değiştiremezsiniz.');
    const u = db.users.find((x) => x.id === Number(id));
    if (!u) throw mockError(404, 'Kullanıcı bulunamadı.');
    u.role = role;
    return clone(pub(u));
  },

  async deleteUser(id) {
    await delay(200);
    const admin = requireUser('admin');
    if (admin.id === Number(id)) throw mockError(400, 'Kendi hesabınızı silemezsiniz.');
    const u = db.users.find((x) => x.id === Number(id));
    if (!u) throw mockError(404, 'Kullanıcı bulunamadı.');
    if (db.courses.some((c) => c.teacherId === u.id)) {
      throw mockError(409, 'Bu kullanıcının dersleri var. Önce dersleri silin.');
    }
    db.users = db.users.filter((x) => x.id !== u.id);
    db.submissions = db.submissions.filter((s) => s.studentId !== u.id);
    db.extensions = db.extensions.filter((e) => e.studentId !== u.id);
    db.courses.forEach((c) => {
      c.studentIds = c.studentIds.filter((sid) => sid !== u.id);
    });
    return { id: u.id };
  },

  async getStudentReport() {
    await delay();
    const u = requireUser('student');
    const grades = db.submissions
      .filter((s) => s.studentId === u.id && s.grade != null)
      .map((s) => {
        const a = findAssignment(s.assignmentId);
        const c = findCourse(a.courseId);
        return {
          id: s.id,
          courseId: c.id,
          courseName: c.name,
          assignmentTitle: a.title,
          grade: s.grade,
          feedback: s.feedback,
          gradedAt: s.gradedAt,
        };
      })
      .sort((a, b) => new Date(a.gradedAt) - new Date(b.gradedAt));
    return clone({ grades });
  },

  async getTeacherReport() {
    await delay();
    const u = requireUser('teacher');
    const myCourses = db.courses.filter((c) => c.teacherId === u.id);
    const myAssignments = db.assignments.filter((a) => myCourses.some((c) => c.id === a.courseId));
    const courses = myCourses.map((c) => {
      const ids = new Set(myAssignments.filter((a) => a.courseId === c.id).map((a) => a.id));
      const grades = db.submissions.filter((s) => ids.has(s.assignmentId) && s.grade != null).map((s) => s.grade);
      return {
        id: c.id,
        name: c.name,
        studentCount: c.studentIds.length,
        gradedCount: grades.length,
        average: grades.length ? round1(grades.reduce((x, y) => x + y, 0) / grades.length) : 0,
      };
    });
    const assignments = myAssignments.map((a) => {
      const c = findCourse(a.courseId);
      const submitted = distinctSubmitters(a.id);
      const total = c.studentIds.length;
      return {
        id: a.id,
        title: a.title,
        courseName: c.name,
        submitted,
        total,
        rate: total ? Math.round((submitted / total) * 100) : 0,
      };
    });
    const studentSet = new Set(myCourses.flatMap((c) => c.studentIds));
    const pendingGrading = db.submissions.filter(
      (s) => s.grade == null && myAssignments.some((a) => a.id === s.assignmentId)
    ).length;
    return clone({
      totals: {
        courses: myCourses.length,
        assignments: myAssignments.length,
        students: studentSet.size,
        pendingGrading,
      },
      courses,
      assignments,
    });
  },
};

export const DEMO_ACCOUNTS = [
  { label: 'Admin', email: 'admin@school.edu', password: 'admin123' },
  { label: 'Eğitmen', email: 'teacher@school.edu', password: 'teacher123' },
  { label: 'Öğrenci', email: 'student@school.edu', password: 'student123' },
];