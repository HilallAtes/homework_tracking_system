// API istemcisi — tüm uçlar docs/api.md sözleşmesine göre.
// Yanıtlar sözleşmedeki biçimde döner; sayfalar alanları doğrudan kullanır.
import axios from 'axios';

export const TOKEN_KEY = 'hts_token';
export const USER_KEY = 'hts_user';

/* ---------- Toast yardımcıları ---------- */
export const toast = (type, message) =>
  window.dispatchEvent(new CustomEvent('app:toast', { detail: { type, message } }));

/* ---------- Hata mesajları ----------
 * Sunucu her hatada { error: { code, message, details } } döner (docs/api.md "Hata kodları").
 * message Türkçedir ve doğrudan gösterilebilir; birkaç kodu arayüzde daha açıklayıcı yazıyoruz.
 */
const CODE_MESSAGES = {
  DEADLINE_PASSED: 'Teslim süresi doldu. Bu ödeve artık dosya yüklenemez.',
  ATTEMPT_EXPIRED: 'Quiz süresi doldu; cevaplarınız artık kaydedilemez.',
  MAX_ATTEMPTS: 'Bu quiz için deneme hakkınız doldu.',
  FORBIDDEN: 'Bu işlem için yetkiniz yok.',
  UNAUTHORIZED: 'Oturumunuzun süresi doldu, lütfen tekrar giriş yapın.',
};

export const getErrorCode = (error) => error?.response?.data?.error?.code || null;

export const getErrorDetails = (error) => error?.response?.data?.error?.details || [];

export function getErrorMessage(error, fallback = 'Beklenmeyen bir hata oluştu.') {
  if (!error) return fallback;
  if (axios.isCancel?.(error) || error.code === 'ERR_CANCELED') return 'İşlem iptal edildi.';
  const apiError = error.response?.data?.error;
  if (apiError) return CODE_MESSAGES[apiError.code] || apiError.message || fallback;
  if (error.response?.status === 413) return 'Dosya çok büyük (413).';
  if (error.response) return `Sunucu hatası (${error.response.status}).`;
  if (error.request) return 'Sunucuya ulaşılamıyor. Backend çalışıyor mu?';
  return error.message || fallback;
}

/* ---------- Axios örneği ---------- */
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 15000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const url = error.config?.url || '';
    // Token geçersiz/süresi dolmuş: oturumu kapat (giriş denemesinin 401'i hariç)
    if (error.response?.status === 401 && !url.startsWith('/auth/login')) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      window.dispatchEvent(new Event('auth:logout'));
    }
    return Promise.reject(error);
  },
);

const data = (promise) => promise.then((r) => r.data);

/* ---------- Dosya indirme (Authorization başlığı gerektiği için blob ile) ---------- */
function fileNameFrom(headers, fallback) {
  const cd = headers?.['content-disposition'] || '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  return plain ? plain[1] : fallback;
}

export async function downloadFile(path, fallbackName = 'dosya') {
  const res = await api.get(path, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileNameFrom(res.headers, fallbackName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Uçlar ---------- */
export const services = {
  // Kimlik
  login: (email, password) => data(api.post('/auth/login', { email, password })),
  register: (payload) => data(api.post('/auth/register', payload)),
  me: () => data(api.get('/auth/me')),
  forgotPassword: (email) => data(api.post('/auth/forgot-password', { email })),
  resetPassword: (token, password) => data(api.post('/auth/reset-password', { token, password })),
  getServerTime: () => data(api.get('/time')),

  // Admin
  getUsers: (params) => data(api.get('/admin/users', { params })),
  setUserRole: (id, role) => data(api.patch(`/admin/users/${id}/role`, { role })),
  setUserStatus: (id, isActive) => data(api.patch(`/admin/users/${id}/status`, { isActive })),

  // Dersler
  getCourses: () => data(api.get('/courses')),
  getCourse: (id) => data(api.get(`/courses/${id}`)),
  createCourse: (payload) => data(api.post('/courses', payload)),
  joinCourse: (joinCode) => data(api.post('/courses/join', { joinCode })),
  getCourseCatalog: () => data(api.get('/courses/catalog')),
  enrollCourse: (id) => data(api.post(`/courses/${id}/enroll`)),
  getCourseStudents: (id) => data(api.get(`/courses/${id}/students`)),
  getCourseArticles: (id) => data(api.get(`/courses/${id}/articles`)),
  getCourseDevelopments: (id) => data(api.get(`/courses/${id}/developments`)),

  // Ödevler
  getCourseAssignments: (courseId) => data(api.get(`/courses/${courseId}/assignments`)),
  createAssignment: (courseId, payload) => data(api.post(`/courses/${courseId}/assignments`, payload)),
  getAssignment: (id) => data(api.get(`/assignments/${id}`)),
  updateAssignment: (id, payload) => data(api.patch(`/assignments/${id}`, payload)),
  deleteAssignment: (id) => api.delete(`/assignments/${id}`),
  publishAssignment: (id) => data(api.post(`/assignments/${id}/publish`)),
  // body: { courseId?, dueAt?, title? } — gönderilmeyen alan kaynaktan alınır
  duplicateAssignment: (id, body = {}) => data(api.post(`/assignments/${id}/duplicate`, body)),
  uploadAssignmentFile: (id, file) => {
    const form = new FormData();
    form.append('file', file);
    return data(api.post(`/assignments/${id}/files`, form, { timeout: 0 }));
  },
  setExtension: (assignmentId, studentId, newDueAt) =>
    data(api.post(`/assignments/${assignmentId}/extensions`, { studentId, newDueAt })),
  // Muaf tutma (eğitmen): muaf ödev öğrencinin ortalamasına girmez
  excuseStudent: (assignmentId, studentId, reason = '') =>
    data(api.put(`/assignments/${assignmentId}/excusals/${studentId}`, { reason })),
  unexcuseStudent: (assignmentId, studentId) => api.delete(`/assignments/${assignmentId}/excusals/${studentId}`),
  // Akran değerlendirmesi (biçimlendirici; nota girmez)
  getPeerReviewSettings: (assignmentId) => data(api.get(`/assignments/${assignmentId}/peer-review/settings`)),
  savePeerReviewSettings: (assignmentId, payload) =>
    data(api.put(`/assignments/${assignmentId}/peer-review/settings`, payload)),
  disablePeerReview: (assignmentId) => api.delete(`/assignments/${assignmentId}/peer-review/settings`),
  distributePeerReviews: (assignmentId) => data(api.post(`/assignments/${assignmentId}/peer-review/distribute`)),
  getPeerReviewTasks: (assignmentId) => data(api.get(`/assignments/${assignmentId}/peer-review/my-tasks`)),
  getReceivedPeerReviews: (assignmentId) => data(api.get(`/assignments/${assignmentId}/peer-review/received`)),
  getPeerReviewOverview: (assignmentId) => data(api.get(`/assignments/${assignmentId}/peer-review/overview`)),
  submitPeerReview: (reviewId, payload) => data(api.put(`/peer-reviews/${reviewId}`, payload)),
  // Özel yorumlar: öğrenci kendi konuşmasını, eğitmen studentId ile öğrencinin konuşmasını kullanır
  getPrivateComments: (assignmentId, studentId) =>
    data(api.get(`/assignments/${assignmentId}/private-comments`, { params: studentId ? { studentId } : {} })),
  addPrivateComment: (assignmentId, body, studentId) =>
    data(
      api.post(`/assignments/${assignmentId}/private-comments`, { body }, { params: studentId ? { studentId } : {} }),
    ),
  getPrivateCommentSummary: (assignmentId) => data(api.get(`/assignments/${assignmentId}/private-comments/summary`)),
  getRubric: (assignmentId) => data(api.get(`/assignments/${assignmentId}/rubric`)),
  saveRubric: (assignmentId, criteria) => data(api.put(`/assignments/${assignmentId}/rubric`, { criteria })),

  // Quiz (kind: 'quiz' olan ödev)
  getQuiz: (assignmentId) => data(api.get(`/assignments/${assignmentId}/quiz`)),
  // body: { settings?, questions? }
  saveQuiz: (assignmentId, body) => data(api.put(`/assignments/${assignmentId}/quiz`, body)),
  startQuizAttempt: (assignmentId) => data(api.post(`/assignments/${assignmentId}/quiz/attempts`)),
  saveQuizAnswers: (assignmentId, attemptId, answers) =>
    data(api.put(`/assignments/${assignmentId}/quiz/attempts/${attemptId}`, { answers })),
  submitQuizAttempt: (assignmentId, attemptId, answers) =>
    data(api.post(`/assignments/${assignmentId}/quiz/attempts/${attemptId}/submit`, answers ? { answers } : {})),
  getMyQuizAttempts: (assignmentId) => data(api.get(`/assignments/${assignmentId}/quiz/my-attempts`)),
  getQuizAttempts: (assignmentId) => data(api.get(`/assignments/${assignmentId}/quiz/attempts`)),
  // scores: [{ questionId, points }]
  setQuizManualPoints: (assignmentId, attemptId, scores, { returnNow = false } = {}) =>
    data(
      api.put(`/assignments/${assignmentId}/quiz/attempts/${attemptId}/manual-points`, {
        scores,
        ...(returnNow ? { returnNow: true } : {}),
      }),
    ),
  // Grup ödevleri
  getAssignmentGroups: (assignmentId) => data(api.get(`/assignments/${assignmentId}/groups`)),
  createAssignmentGroup: (assignmentId, payload) => data(api.post(`/assignments/${assignmentId}/groups`, payload)),
  updateAssignmentGroup: (assignmentId, groupId, payload) =>
    data(api.patch(`/assignments/${assignmentId}/groups/${groupId}`, payload)),
  deleteAssignmentGroup: (assignmentId, groupId) => api.delete(`/assignments/${assignmentId}/groups/${groupId}`),
  createRandomGroups: (assignmentId, size, replace = false) =>
    data(api.post(`/assignments/${assignmentId}/groups/random`, { size, replace })),
  getMyGroup: (assignmentId) => data(api.get(`/assignments/${assignmentId}/my-group`)),

  // Teslimler
  submitAssignment: (id, file, { onProgress, signal } = {}) => {
    const form = new FormData();
    form.append('file', file);
    return data(
      api.post(`/assignments/${id}/submissions`, form, {
        timeout: 0,
        signal,
        onUploadProgress: (e) => {
          const total = e.total || file.size || 1;
          onProgress?.(Math.min(100, Math.round((e.loaded * 100) / total)));
        },
      }),
    );
  },
  getAssignmentSubmissions: (id, filter = 'all') =>
    data(api.get(`/assignments/${id}/submissions`, { params: { filter } })),
  getMySubmissions: (id) => data(api.get(`/assignments/${id}/my-submissions`)),

  // Notlar ve geri bildirim
  // rubricScores verilirse puan sunucuda ölçüt puanlarının toplamı olarak hesaplanır
  // returnNow: true → not kaydedilir ve öğrenciye hemen geri verilir
  gradeSubmission: (submissionId, points, rubricScores, { returnNow = false } = {}) =>
    data(
      api.put(`/submissions/${submissionId}/grade`, {
        points,
        ...(rubricScores ? { rubricScores } : {}),
        ...(returnNow ? { returnNow: true } : {}),
      }),
    ),
  returnAssignmentGrades: (assignmentId, submissionIds) =>
    data(api.post(`/assignments/${assignmentId}/return-grades`, submissionIds ? { submissionIds } : {})),
  getFeedback: (gradeId) => data(api.get(`/grades/${gradeId}/feedback`)),
  addFeedback: (gradeId, body) => data(api.post(`/grades/${gradeId}/feedback`, { body })),

  // Raporlar
  getMyAverage: (courseId) => data(api.get(`/courses/${courseId}/my-average`)),
  getCourseStats: (courseId) => data(api.get(`/courses/${courseId}/stats`)),
  getAssignmentGradeStats: (id) => data(api.get(`/assignments/${id}/grade-stats`)),
  getAssignmentSimilarity: (id, threshold) =>
    data(api.get(`/assignments/${id}/similarity`, { params: { threshold }, timeout: 120000 })),
  downloadGradebook: (courseId, code) =>
    downloadFile(`/courses/${courseId}/gradebook.csv`, `${code}-not-cizelgesi.csv`),

  // Dosyalar
  downloadAssignmentFile: (fileId, name) => downloadFile(`/files/assignments/${fileId}`, name),
  downloadSubmissionFile: (fileId, name) => downloadFile(`/files/submissions/${fileId}`, name),

  // Duyurular
  getCourseAnnouncements: (courseId) => data(api.get(`/courses/${courseId}/announcements`)),
  createAnnouncement: (courseId, payload) => data(api.post(`/courses/${courseId}/announcements`, payload)),
  updateAnnouncement: (id, payload) => data(api.patch(`/announcements/${id}`, payload)),
  deleteAnnouncement: (id) => api.delete(`/announcements/${id}`),
  getAnnouncementComments: (id) => data(api.get(`/announcements/${id}/comments`)),
  addAnnouncementComment: (id, body) => data(api.post(`/announcements/${id}/comments`, { body })),
  deleteAnnouncementComment: (id, commentId) => api.delete(`/announcements/${id}/comments/${commentId}`),

  // Materyaller ve konular
  getCourseTopics: (courseId) => data(api.get(`/courses/${courseId}/topics`)),
  createTopic: (courseId, title) => data(api.post(`/courses/${courseId}/topics`, { title })),
  // payload: { title?, position? } — position 0'dan başlayan hedef sıra
  updateTopic: (id, payload) => data(api.patch(`/topics/${id}`, payload)),
  deleteTopic: (id) => api.delete(`/topics/${id}`),
  getCourseMaterials: (courseId) => data(api.get(`/courses/${courseId}/materials`)),
  createMaterial: (courseId, payload) => data(api.post(`/courses/${courseId}/materials`, payload)),
  // Öğrenci için materyali "görüldü" olarak işaretler
  getMaterial: (id) => data(api.get(`/materials/${id}`)),
  updateMaterial: (id, payload) => data(api.patch(`/materials/${id}`, payload)),
  deleteMaterial: (id) => api.delete(`/materials/${id}`),
  getMaterialViews: (id) => data(api.get(`/materials/${id}/views`)),
  uploadMaterialFile: (id, file) => {
    const form = new FormData();
    form.append('file', file);
    return data(api.post(`/materials/${id}/files`, form, { timeout: 0 }));
  },
  deleteMaterialFile: (id, fileId) => api.delete(`/materials/${id}/files/${fileId}`),
  downloadMaterialFile: (fileId, name) => downloadFile(`/files/materials/${fileId}`, name),

  // Yoklama
  getAttendanceSessions: (courseId) => data(api.get(`/courses/${courseId}/attendance/sessions`)),
  createAttendanceSession: (courseId, payload) => data(api.post(`/courses/${courseId}/attendance/sessions`, payload)),
  getAttendanceSession: (id) => data(api.get(`/attendance/sessions/${id}`)),
  // payload: { title?, startsAt?, closeCheckin?: true }
  updateAttendanceSession: (id, payload) => data(api.patch(`/attendance/sessions/${id}`, payload)),
  deleteAttendanceSession: (id) => api.delete(`/attendance/sessions/${id}`),
  // records: [{ studentId, status, note? }]
  saveAttendanceRecords: (id, records) => data(api.put(`/attendance/sessions/${id}/records`, { records })),
  // Düz kod yalnızca bu yanıtta döner
  openAttendanceCheckin: (id, minutes = 10) => data(api.post(`/attendance/sessions/${id}/open-checkin`, { minutes })),
  attendanceCheckIn: (courseId, code) => data(api.post(`/courses/${courseId}/attendance/check-in`, { code })),
  getMyAttendance: (courseId) => data(api.get(`/courses/${courseId}/attendance/me`)),
  downloadAttendanceReport: (courseId, code) =>
    downloadFile(`/courses/${courseId}/attendance/report.csv`, `${code}-yoklama.csv`),

  // Rozetler
  getMyBadges: () => data(api.get('/badges/me')),
  getCourseBadges: (courseId) => data(api.get(`/courses/${courseId}/badges`)),
  // payload: { name, description?, icon?, color? }
  createCourseBadge: (courseId, payload) => data(api.post(`/courses/${courseId}/badges`, payload)),
  updateBadge: (id, payload) => data(api.patch(`/badges/${id}`, payload)),
  deleteBadge: (id) => api.delete(`/badges/${id}`),
  awardBadge: (id, studentIds, note = '') => data(api.post(`/badges/${id}/award`, { studentIds, note })),
  revokeBadge: (id, studentId) => api.delete(`/badges/${id}/award/${studentId}`),
  recomputeCourseBadges: (courseId) => data(api.post(`/courses/${courseId}/badges/recompute`)),

  // Takvim (from/to: ISO tarih)
  getCalendar: (from, to) => data(api.get('/calendar', { params: { from, to } })),
  getCalendarFeedToken: () => data(api.get('/calendar/feed-token')),
  rotateCalendarFeedToken: () => data(api.post('/calendar/feed-token')),
  revokeCalendarFeedToken: () => api.delete('/calendar/feed-token'),
  downloadCalendar: () => downloadFile('/calendar/export.ics', 'odev-takvimi.ics'),

  // Bildirimler
  getNotifications: (params) => data(api.get('/notifications', { params })),
  markNotificationRead: (id) => data(api.patch(`/notifications/${id}/read`)),
  markAllNotificationsRead: () => data(api.patch('/notifications/read-all')),
};

export default api;
