// Ortak biçimlendirme yardımcıları. Sunucu tarihleri UTC ISO gelir; burada yerel saate çevrilir.
export const fmtDate = (d) =>
  d ? new Date(d).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export const fmtSize = (b) =>
  b == null ? '—' : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(2)} MB`;

export const bytesToMB = (b) => Math.round((b / 1024 / 1024) * 100) / 100;
export const mbToBytes = (mb) => Math.round(Number(mb) * 1024 * 1024);

// <input type="datetime-local"> değeri ↔ Date
export const toLocalInput = (d) => {
  const date = new Date(d);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

// Uzantılar sunucuda noktasız saklanır ("pdf"); arayüzde ".pdf" gösterilir
export const extLabel = (exts = []) => exts.map((e) => `.${e}`).join(', ');

export const ROLE_LABELS = { student: 'Öğrenci', instructor: 'Eğitmen', admin: 'Yönetici' };

export const STATUS_LABELS = {
  submitted: 'Teslim edildi',
  late: 'Geç teslim',
  missing: 'Teslim yok',
  excused: 'Muaf',
};
