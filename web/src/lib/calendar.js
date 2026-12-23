// Takvim sayfası yardımcıları. Günler tarayıcının yerel saatine göre hesaplanır; hafta pazartesi başlar.

export const WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

export const monthTitle = (d) => d.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });

export const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
export const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);

// Yerel gün anahtarı: "2026-12-22"
export const dayKey = (d) => {
  const date = new Date(d);
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${day}`;
};

// Ayın görünümü: ayın ilk gününü içeren haftanın pazartesisinden başlayan 6 hafta (42 gün)
export function buildMonthGrid(month) {
  const first = startOfMonth(month);
  const offset = (first.getDay() + 6) % 7; // pazartesi = 0
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

// Izgaranın kapsadığı aralık [from, to) — API sorgusu için
export function gridRange(month) {
  const days = buildMonthGrid(month);
  const last = days[days.length - 1];
  return { from: days[0], to: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1) };
}

export function groupByDay(events) {
  const map = new Map();
  for (const ev of events) {
    const key = dayKey(ev.at);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(ev);
  }
  return map;
}

// Olaya tıklanınca gidilecek sayfa: öğrenci → ödev; eğitmen → yayındaysa notlandırma, taslaksa ders
export function eventLink(ev, role) {
  if (role === 'student') return `/assignments/${ev.assignmentId}`;
  if (ev.isPublished) return `/grading/${ev.assignmentId}`;
  return `/courses/${ev.courseId}`;
}

export const STUDENT_STATUS = {
  submitted: { label: 'Teslim edildi', className: 'bg-emerald-100 text-emerald-700' },
  late: { label: 'Geç teslim edildi', className: 'bg-amber-100 text-amber-700' },
  pending: { label: 'Bekliyor', className: 'bg-indigo-100 text-indigo-700' },
  overdue: { label: 'Gecikti', className: 'bg-red-100 text-red-700' },
  excused: { label: 'Muaf', className: 'bg-sky-100 text-sky-700' },
};

// Izgaradaki olay rozeti rengi ve etiketi
export function eventStyle(ev, role) {
  if (role === 'student') return STUDENT_STATUS[ev.status] || STUDENT_STATUS.pending;
  if (ev.type === 'publish') return { label: 'Yayın', className: 'bg-violet-100 text-violet-700' };
  if (!ev.isPublished)
    return { label: 'Taslak', className: 'border border-dashed border-slate-300 bg-slate-50 text-slate-600' };
  return { label: 'Teslim', className: 'bg-indigo-100 text-indigo-700' };
}

export const fmtTime = (d) => new Date(d).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
