import axios from 'axios';
import { mockApi } from './mockData';

const TOKEN_KEY = 'hts_token';
const USER_KEY = 'hts_user';

/* ---------- Mock modu ---------- */
let mockMode = false;
export const isMockMode = () => mockMode;
const enableMock = () => {
  if (!mockMode) {
    mockMode = true;
    window.dispatchEvent(new CustomEvent('app:mockmode'));
  }
};

/* ---------- Yardımcılar ---------- */
export const toast = (type, message) =>
  window.dispatchEvent(new CustomEvent('app:toast', { detail: { type, message } }));

export const getErrorMessage = (error, fallback = 'Beklenmeyen bir hata oluştu.') =>
  error?.userMessage ||
  error?.response?.data?.message ||
  (error?.request && !error?.response ? 'Sunucuya ulaşılamıyor.' : error?.message) ||
  fallback;

// 413 / 415 için global, anlaşılır hata mesajı
const notifyUploadErrors = (error) => {
  const status = error?.response?.status;
  if (status === 413) {
    error.userMessage = 'Dosya çok büyük (413). Sunucunun kabul ettiği maksimum boyutu aştınız.';
    toast('error', error.userMessage);
  } else if (status === 415) {
    error.userMessage = 'Desteklenmeyen dosya türü (415). Lütfen izin verilen bir formatta dosya yükleyin.';
    toast('error', error.userMessage);
  }
};

/* ---------- Axios instance ---------- */
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 10000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => {
    // Statik sunucu index.html döndürürse (API yok) bunu ağ hatası say → mock'a düş
    if (typeof response.data === 'string' && response.data.trim().startsWith('<')) {
      return Promise.reject(Object.assign(new Error('Geçersiz API yanıtı'), { request: true }));
    }
    return response;
  },
  (error) => {
    const status = error.response?.status;
    const url = error.config?.url || '';
    if (status === 401 && !url.includes('/auth/')) {
      // Token geçersiz: oturumu temizle, AuthContext /login'e yönlendirir
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      window.dispatchEvent(new Event('auth:logout'));
    }
    notifyUploadErrors(error);
    return Promise.reject(error);
  }
);

/* ---------- Gerçek API + mock fallback ---------- */
// Backend kapalı / ulaşılamaz / 5xx ise otomatik olarak mock katmanına geçer.
// 4xx hataları (401, 403, 413, 415 ...) gerçek hata olarak fırlatılır.
// fallback:false → ağ hatasında mock'a düşmez (örn. dosya yükleme: sahte "başarılı" göstermemek için).
const endpoint =
  (name, real, { fallback = true } = {}) =>
  async (...args) => {
    if (!mockMode) {
      try {
        return await real(...args);
      } catch (e) {
        if (e.response && e.response.status < 500) throw e;
        if (!fallback) throw e;
        enableMock();
      }
    }
    try {
      return await mockApi[name](...args);
    } catch (e) {
      // Mock'ta oturum geçersizse (örn. sayfa yenilenince bellek sıfırlandı) çıkış yap
      if (e.response?.status === 401) window.dispatchEvent(new Event('auth:logout'));
      notifyUploadErrors(e);
      throw e;
    }
  };

const data = (promise) => promise.then((r) => r.data);

export const services = {
  login: endpoint('login', (p) => data(api.post('/auth/login', p))),
  register: endpoint('register', (p) => data(api.post('/auth/register', p))),
  getServerTime: endpoint('getServerTime', () => data(api.get('/server-time'))),

  getCourses: endpoint('getCourses', () => data(api.get('/courses'))),
  createCourse: endpoint('createCourse', (p) => data(api.post('/courses', p))),
  deleteCourse: endpoint('deleteCourse', (id) => data(api.delete(`/courses/${id}`))),
  joinCourse: endpoint('joinCourse', (code) => data(api.post('/courses/join', { code }))),

  getCourseAssignments: endpoint('getCourseAssignments', (courseId) =>
    data(api.get(`/courses/${courseId}/assignments`))
  ),
  createAssignment: endpoint('createAssignment', (courseId, p) =>
    data(api.post(`/courses/${courseId}/assignments`, p))
  ),
  getAssignment: endpoint('getAssignment', (id) => data(api.get(`/assignments/${id}`))),

  submitAssignment: endpoint(
    'submitAssignment',
    (id, file, onProgress) => {
      const form = new FormData();
      form.append('file', file);
      return data(
        api.post(`/assignments/${id}/submissions`, form, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 0,
          onUploadProgress: (e) => {
            const total = e.total || file.size || 1;
            onProgress?.(Math.min(100, Math.round((e.loaded * 100) / total)));
          },
        })
      );
    },
    { fallback: false }
  ),

  getTeacherAssignments: endpoint('getTeacherAssignments', () => data(api.get('/teacher/assignments'))),
  getAssignmentSubmissions: endpoint('getAssignmentSubmissions', (id) =>
    data(api.get(`/assignments/${id}/submissions`))
  ),
  gradeSubmission: endpoint('gradeSubmission', (id, p) => data(api.patch(`/submissions/${id}/grade`, p))),
  setExtension: endpoint('setExtension', (assignmentId, studentId, until) =>
    data(api.put(`/assignments/${assignmentId}/extensions/${studentId}`, { until }))
  ),

  getUsers: endpoint('getUsers', () => data(api.get('/users'))),
  updateUserRole: endpoint('updateUserRole', (id, role) => data(api.patch(`/users/${id}/role`, { role }))),
  deleteUser: endpoint('deleteUser', (id) => data(api.delete(`/users/${id}`))),

  getStudentReport: endpoint('getStudentReport', () => data(api.get('/reports/student'))),
  getTeacherReport: endpoint('getTeacherReport', () => data(api.get('/reports/teacher'))),
};

export default api;