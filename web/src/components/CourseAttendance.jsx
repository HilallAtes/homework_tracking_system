import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarCheck, Download, KeyRound, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { fmtDate, toLocalInput } from '../lib/format';

// Yoklama ("Yoklama"): eğitmen oturum açar, öğrencileri Var/Geç/Yok/İzinli işaretler, isterse kodla
// yoklama açar; öğrenci kodu girer ve kendi geçmişini/katılım oranını görür.
// Katılım oranı = (Var + Geç) / (başlamış oturum − İzinli); işaretlenmemiş başlamış oturum Yok sayılır.

export const ATTENDANCE_STATUSES = [
  { value: 'present', label: 'Var', on: 'bg-emerald-600 text-white', badge: 'bg-emerald-100 text-emerald-700' },
  { value: 'late', label: 'Geç', on: 'bg-amber-500 text-white', badge: 'bg-amber-100 text-amber-700' },
  { value: 'absent', label: 'Yok', on: 'bg-red-600 text-white', badge: 'bg-red-100 text-red-700' },
  { value: 'excused', label: 'İzinli', on: 'bg-sky-600 text-white', badge: 'bg-sky-100 text-sky-700' },
];
const STATUS_BY_VALUE = Object.fromEntries(ATTENDANCE_STATUSES.map((s) => [s.value, s]));
const TITLE_MAX = 200;
const NOTE_MAX = 500;
const CHECKIN_MINUTES = 10;

const sessionName = (s) => s.title || fmtDate(s.startsAt);

function StatusPill({ status }) {
  const s = STATUS_BY_VALUE[status];
  if (!s) return <span className="badge bg-slate-100 text-slate-500">İşaretlenmedi</span>;
  return <span className={`badge ${s.badge}`}>{s.label}</span>;
}

// Bitiş zamanına kalan süre (mm:ss); süre dolunca onExpire bir kez çağrılır
function useRemaining(expiresAt, onExpire) {
  const [now, setNow] = useState(() => Date.now());
  const cb = useRef(onExpire);
  cb.current = onExpire;
  useEffect(() => {
    if (!expiresAt) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  const ms = expiresAt ? new Date(expiresAt).getTime() - now : 0;
  const expired = expiresAt !== null && ms <= 0;
  useEffect(() => {
    if (expired) cb.current?.();
  }, [expired]);
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

/* ---------- Eğitmen: bir oturumun işaretleme ızgarası ---------- */
function SessionEditor({ sessionId, onClose, onChanged }) {
  const [session, setSession] = useState(null);
  const [rows, setRows] = useState({}); // studentId → { status, note }
  const [dirty, setDirty] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const [checkin, setCheckin] = useState(null); // { code, expiresAt }
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  // Sunucudaki kayıtlar alınır; yerelde değiştirilmiş (kaydedilmemiş) satırlar korunur
  const load = useCallback(async () => {
    try {
      const { session: s } = await services.getAttendanceSession(sessionId);
      setSession(s);
      setRows((prev) => {
        const next = { ...prev };
        for (const r of s.records) {
          if (!dirtyRef.current.has(r.student.id)) next[r.student.id] = { status: r.status, note: r.note };
        }
        return next;
      });
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  }, [sessionId]);

  useEffect(() => {
    load();
  }, [load]);

  // Kod açıkken öğrencilerin kendi işaretlemeleri birkaç saniyede bir yansır
  useEffect(() => {
    if (!checkin) return undefined;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [checkin, load]);

  const remaining = useRemaining(checkin?.expiresAt ?? null, () => {
    setCheckin(null);
    load();
    onChanged?.();
  });

  const setRow = (studentId, patch) => {
    setRows((prev) => ({ ...prev, [studentId]: { ...prev[studentId], ...patch } }));
    setDirty((prev) => new Set(prev).add(studentId));
  };

  const markAllPresent = () => {
    if (!session) return;
    const next = { ...rows };
    for (const r of session.records) next[r.student.id] = { ...next[r.student.id], status: 'present' };
    setRows(next);
    setDirty(new Set(session.records.map((r) => r.student.id)));
  };

  const save = async () => {
    const records = session.records
      .filter((r) => dirty.has(r.student.id) && rows[r.student.id]?.status)
      .map((r) => ({
        studentId: r.student.id,
        status: rows[r.student.id].status,
        note: rows[r.student.id].note ?? '',
      }));
    if (records.length === 0) {
      toast('error', 'Kaydedilecek değişiklik yok.');
      return;
    }
    setSaving(true);
    try {
      const { session: s } = await services.saveAttendanceRecords(sessionId, records);
      setSession(s);
      setDirty(new Set());
      setRows(Object.fromEntries(s.records.map((r) => [r.student.id, { status: r.status, note: r.note }])));
      toast('success', 'Yoklama kaydedildi.');
      onChanged?.();
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const openCheckin = async () => {
    try {
      const r = await services.openAttendanceCheckin(sessionId, CHECKIN_MINUTES);
      setCheckin({ code: r.code, expiresAt: r.expiresAt });
      onChanged?.();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const closeCheckin = async () => {
    try {
      await services.updateAttendanceSession(sessionId, { closeCheckin: true });
      setCheckin(null);
      await load();
      onChanged?.();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  if (!session) return <p className="py-3 text-sm text-slate-500">Yükleniyor…</p>;

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3" data-testid="attendance-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          {sessionName(session)} <span className="text-xs text-slate-500">• {fmtDate(session.startsAt)}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            className="btn btn-secondary !px-2 !py-1 text-xs"
            onClick={markAllPresent}
            data-testid="mark-all-present"
          >
            Hepsini Var işaretle
          </button>
          {!checkin && (
            <button className="btn btn-secondary !px-2 !py-1 text-xs" onClick={openCheckin} data-testid="open-checkin">
              <KeyRound className="h-3.5 w-3.5" /> Kodla yoklama aç
            </button>
          )}
          <button className="btn btn-secondary !px-2 !py-1 text-xs" onClick={load} aria-label="Listeyi yenile">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button className="btn btn-secondary !px-2 !py-1 text-xs" onClick={onClose} aria-label="Kapat">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {checkin && (
        <div className="rounded-lg bg-indigo-50 p-4 text-center" data-testid="checkin-panel">
          <p className="text-sm text-slate-600">Öğrenciler bu kodu ders sayfasındaki Yoklama bölümüne girsin</p>
          <p className="my-2 font-mono text-5xl font-bold tracking-widest text-indigo-700" data-testid="checkin-code">
            {checkin.code}
          </p>
          <p className="text-sm text-slate-600">
            Kalan süre:{' '}
            <span className="font-mono font-semibold" data-testid="checkin-remaining">
              {remaining}
            </span>
          </p>
          <button
            className="btn btn-secondary mt-2 !px-2 !py-1 text-xs"
            onClick={closeCheckin}
            data-testid="close-checkin"
          >
            Kodu kapat
          </button>
        </div>
      )}

      {session.records.length === 0 ? (
        <p className="text-sm text-slate-500">Bu derse henüz öğrenci katılmadı.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {session.records.map((r) => {
            const row = rows[r.student.id] ?? {};
            return (
              <li
                key={r.student.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
                data-testid="attendance-row"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{r.student.fullName}</p>
                  <p className="truncate text-xs text-slate-500">
                    {r.student.email}
                    {r.selfCheckin && !dirty.has(r.student.id) && ' • kodla katıldı'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex overflow-hidden rounded-lg border border-slate-200" role="group">
                    {ATTENDANCE_STATUSES.map((s) => (
                      <button
                        key={s.value}
                        type="button"
                        className={`px-2 py-1 text-xs font-medium ${row.status === s.value ? s.on : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                        aria-pressed={row.status === s.value}
                        aria-label={`${r.student.fullName}: ${s.label}`}
                        onClick={() => setRow(r.student.id, { status: s.value })}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                  <input
                    className="input !w-40 !py-1 text-xs"
                    placeholder="Not (isteğe bağlı)"
                    aria-label={`${r.student.fullName} notu`}
                    maxLength={NOTE_MAX}
                    value={row.note ?? ''}
                    onChange={(e) => setRow(r.student.id, { note: e.target.value })}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex justify-end">
        <button
          className="btn btn-primary"
          onClick={save}
          disabled={saving || dirty.size === 0}
          data-testid="save-attendance"
        >
          Kaydet{dirty.size > 0 ? ` (${dirty.size})` : ''}
        </button>
      </div>
    </div>
  );
}

/* ---------- Eğitmen görünümü ---------- */
function InstructorAttendance({ courseId, courseCode }) {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [startsAt, setStartsAt] = useState('');
  const [title, setTitle] = useState('');
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async () => {
    try {
      setSessions((await services.getAttendanceSessions(courseId)).items);
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [courseId]);

  useEffect(() => {
    load();
  }, [load]);

  const startCreate = () => {
    setStartsAt(toLocalInput(new Date()));
    setTitle('');
    setCreating(true);
  };

  const create = async (e) => {
    e.preventDefault();
    try {
      const { session } = await services.createAttendanceSession(courseId, {
        startsAt: new Date(startsAt).toISOString(),
        title: title.trim(),
      });
      setCreating(false);
      setOpenId(session.id);
      toast('success', 'Yoklama oturumu oluşturuldu.');
      await load();
    } catch (err) {
      toast('error', getErrorMessage(err));
    }
  };

  const remove = async (s) => {
    if (!window.confirm(`"${sessionName(s)}" yoklaması silinsin mi? Kayıtlar da silinir.`)) return;
    try {
      await services.deleteAttendanceSession(s.id);
      if (openId === s.id) setOpenId(null);
      toast('success', 'Yoklama oturumu silindi.');
      await load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <CalendarCheck className="h-5 w-5" /> Yoklama
        </h2>
        <div className="flex flex-wrap gap-2">
          <button
            className="btn btn-secondary"
            onClick={() =>
              services.downloadAttendanceReport(courseId, courseCode).catch((e) => toast('error', getErrorMessage(e)))
            }
            data-testid="attendance-csv"
          >
            <Download className="h-4 w-4" /> Rapor (CSV)
          </button>
          {!creating && (
            <button className="btn btn-primary" onClick={startCreate} data-testid="new-attendance-session">
              <Plus className="h-4 w-4" /> Oturum ekle
            </button>
          )}
        </div>
      </div>

      {creating && (
        <form className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3" onSubmit={create}>
          <div>
            <label className="label" htmlFor="att-starts">
              Tarih ve saat
            </label>
            <input
              id="att-starts"
              type="datetime-local"
              className="input"
              required
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="att-title">
              Başlık (isteğe bağlı)
            </label>
            <input
              id="att-title"
              className="input"
              placeholder="3. Hafta Ders"
              maxLength={TITLE_MAX}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="flex items-end gap-2">
            <button type="submit" className="btn btn-primary" data-testid="create-attendance-session">
              Oluştur
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setCreating(false)}>
              Vazgeç
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-sm text-slate-500">Yükleniyor…</p>
      ) : sessions.length === 0 ? (
        <p className="py-4 text-center text-sm text-slate-500">Henüz yoklama oturumu yok.</p>
      ) : (
        <ul className="divide-y divide-slate-100" data-testid="attendance-sessions">
          {sessions.map((s) => (
            <li key={s.id} className="py-2" data-testid="attendance-session">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{sessionName(s)}</p>
                  <p className="text-xs text-slate-500">
                    {fmtDate(s.startsAt)} • Var {s.counts.present} • Geç {s.counts.late} • Yok {s.counts.absent} •
                    İzinli {s.counts.excused}
                    {s.counts.unmarked > 0 && ` • İşaretlenmedi ${s.counts.unmarked}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {s.checkinOpen && <span className="badge bg-indigo-100 text-indigo-700">Kod açık</span>}
                  <button
                    className="btn btn-secondary !px-2 !py-1 text-xs"
                    onClick={() => setOpenId(openId === s.id ? null : s.id)}
                    data-testid="take-attendance"
                  >
                    Yoklama al
                  </button>
                  <button
                    className="btn btn-secondary !px-2 !py-1 text-xs text-red-600"
                    onClick={() => remove(s)}
                    aria-label="Oturumu sil"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              {openId === s.id && (
                <div className="mt-2">
                  <SessionEditor sessionId={s.id} onClose={() => setOpenId(null)} onChanged={load} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ---------- Öğrenci görünümü ---------- */
function StudentAttendance({ courseId }) {
  const [me, setMe] = useState(null);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      setMe(await services.getMyAttendance(courseId));
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  }, [courseId]);

  useEffect(() => {
    load();
  }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    if (!code.trim()) return;
    setSending(true);
    try {
      const r = await services.attendanceCheckIn(courseId, code.trim());
      toast('success', `Yoklamaya katıldınız: ${sessionName(r.session)} (${STATUS_BY_VALUE[r.status]?.label}).`);
      setCode('');
      await load();
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const now = Date.now();
  const s = me?.summary;

  return (
    <>
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <CalendarCheck className="h-5 w-5" /> Yoklama
      </h2>
      {!me ? (
        <p className="text-sm text-slate-500">Yükleniyor…</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="attendance-summary">
            <span className="rounded-lg bg-indigo-50 px-3 py-2">
              Katılım oranı:{' '}
              <strong className="text-indigo-700" data-testid="attendance-rate">
                {s.rate === null ? '—' : `%${String(s.rate).replace('.', ',')}`}
              </strong>
            </span>
            <span className="text-slate-600">
              Var {s.present} • Geç {s.late} • Yok {s.absent} • İzinli {s.excused}
            </span>
          </div>

          {me.checkinOpen && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={submit} data-testid="checkin-form">
              <div>
                <label className="label" htmlFor="att-code">
                  Yoklama kodu
                </label>
                <input
                  id="att-code"
                  className="input !w-40 font-mono uppercase tracking-widest"
                  autoComplete="off"
                  maxLength={20}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={sending || !code.trim()}>
                Yoklamaya katıl
              </button>
            </form>
          )}

          {me.items.length === 0 ? (
            <p className="text-sm text-slate-500">Bu derste henüz yoklama alınmadı.</p>
          ) : (
            <ul className="divide-y divide-slate-100" data-testid="my-attendance">
              {me.items.map((i) => (
                <li key={i.session.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">{sessionName(i.session)}</p>
                    <p className="text-xs text-slate-500">
                      {fmtDate(i.session.startsAt)}
                      {i.note && ` • ${i.note}`}
                    </p>
                  </div>
                  {new Date(i.session.startsAt).getTime() > now && !i.status ? (
                    <span className="badge bg-slate-100 text-slate-500">Henüz başlamadı</span>
                  ) : (
                    <StatusPill status={i.status} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

export default function CourseAttendance({ courseId, courseCode, isInstructor }) {
  return (
    <div id="yoklama" className="card space-y-4" data-testid="course-attendance">
      {isInstructor ? (
        <InstructorAttendance courseId={courseId} courseCode={courseCode} />
      ) : (
        <StudentAttendance courseId={courseId} />
      )}
    </div>
  );
}
