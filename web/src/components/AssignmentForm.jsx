import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { getErrorDetails, getErrorMessage, services } from '../api/client';
import { bytesToMB, mbToBytes, toLocalInput } from '../lib/format';

const EXTENSIONS = ['pdf', 'docx', 'zip', 'pptx', 'txt', 'png', 'jpg'];

const fromAssignment = (a, withAssignees = false) => ({
  // 'file': dosya teslimi, 'quiz': quiz/test (sorular ayrıca Quiz düzenleyicide girilir)
  kind: a?.kind ?? 'file',
  title: a?.title ?? '',
  description: a?.description ?? '',
  dueAt: toLocalInput(a?.dueAt ?? Date.now() + 7 * 24 * 3600e3),
  weight: a?.weight ?? 20,
  maxPoints: a?.maxPoints ?? 100,
  allowedExtensions: a?.allowedExtensions ?? ['pdf'],
  maxSizeMB: a ? bytesToMB(a.maxFileSizeBytes) : 10,
  latePolicy: a?.latePolicy ?? 'closed',
  lateWindowHours: a?.lateWindowHours || 24,
  latePenaltyPercent: a?.latePenaltyPercent || 10,
  missingCountsAsZero: a?.missingCountsAsZero ?? true,
  isGroup: a?.isGroup ?? false,
  // Zamanlanmış yayın yalnızca taslak ödevde ayarlanır
  isPublished: a?.isPublished ?? false,
  scheduleEnabled: Boolean(a?.scheduledPublishAt),
  scheduledPublishAt: toLocalInput(a?.scheduledPublishAt ?? Date.now() + 24 * 3600e3),
  // Atanan: yalnızca ders bilgisiyle açılan formda (courseId) yönetilir; yoksa alan hiç gönderilmez
  ...(withAssignees
    ? { assignMode: a?.assigneeIds?.length ? 'selected' : 'all', assigneeIds: a?.assigneeIds ?? [] }
    : {}),
});

// Form durumu → POST/PATCH gövdesi (docs/api.md Assignment alanları)
export function toPayload(f) {
  const penalty = f.latePolicy === 'penalty';
  return {
    kind: f.kind ?? 'file',
    title: f.title.trim(),
    description: f.description,
    dueAt: new Date(f.dueAt).toISOString(),
    weight: Number(f.weight),
    maxPoints: Number(f.maxPoints),
    allowedExtensions: f.allowedExtensions,
    maxFileSizeBytes: mbToBytes(f.maxSizeMB),
    latePolicy: f.latePolicy,
    lateWindowHours: penalty ? Number(f.lateWindowHours) : 0,
    latePenaltyPercent: penalty ? Number(f.latePenaltyPercent) : 0,
    missingCountsAsZero: f.missingCountsAsZero,
    isGroup: f.kind !== 'quiz' && Boolean(f.isGroup),
    // Taslakta: işaretliyse yayın zamanı, değilse null (zamanlamayı kaldırır). Yayındaki ödevde gönderilmez.
    ...(f.isPublished
      ? {}
      : { scheduledPublishAt: f.scheduleEnabled ? new Date(f.scheduledPublishAt).toISOString() : null }),
    // Tüm sınıf: null; seçili öğrenciler: kimlik listesi
    ...(f.assignMode ? { assigneeIds: f.assignMode === 'selected' ? f.assigneeIds : null } : {}),
  };
}

/* Ödev oluşturma/düzenleme formu (#14). onSubmit(payload) → Promise.
 * courseId verilirse "Atanan" bölümü gösterilir (tüm sınıf / seçili öğrenciler). */
export default function AssignmentForm({ initial, onSubmit, onCancel, submitLabel = 'Kaydet', courseId }) {
  const [f, setF] = useState(() => fromAssignment(initial, Boolean(courseId)));
  const [students, setStudents] = useState(null);
  const [studentsError, setStudentsError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const set = (key) => (e) => setF({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const toggleExt = (ext) =>
    setF((cur) => ({
      ...cur,
      allowedExtensions: cur.allowedExtensions.includes(ext)
        ? cur.allowedExtensions.filter((x) => x !== ext)
        : [...cur.allowedExtensions, ext],
    }));

  useEffect(() => {
    if (!courseId) return undefined;
    let alive = true;
    services
      .getCourseStudents(courseId)
      .then((d) => alive && setStudents(d.items))
      .catch((err) => alive && setStudentsError(getErrorMessage(err)));
    return () => {
      alive = false;
    };
  }, [courseId]);

  const toggleStudent = (id) =>
    setF((cur) => ({
      ...cur,
      assigneeIds: cur.assigneeIds.includes(id) ? cur.assigneeIds.filter((x) => x !== id) : [...cur.assigneeIds, id],
    }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setFieldErrors({});
    if (f.kind !== 'quiz') {
      if (f.allowedExtensions.length === 0) return setError('En az bir dosya türü seçin.');
      if (Number(f.maxSizeMB) <= 0 || Number(f.maxSizeMB) > 50)
        return setError('Dosya boyutu 0–50 MB arasında olmalı.');
    }
    if (!f.isPublished && f.scheduleEnabled) {
      const at = new Date(f.scheduledPublishAt).getTime();
      if (!(at > Date.now())) return setError('Yayın zamanı gelecekte olmalı.');
      if (at >= new Date(f.dueAt).getTime()) return setError('Yayın zamanı son teslim tarihinden önce olmalı.');
    }
    let payloadForm = f;
    if (f.assignMode === 'selected') {
      // Dersten ayrılmış öğrenciler listeden düşer (sunucu kayıtsız öğrenciyi reddeder)
      const enrolled = students ? new Set(students.map((s) => s.id)) : null;
      const ids = enrolled ? f.assigneeIds.filter((id) => enrolled.has(id)) : f.assigneeIds;
      if (ids.length === 0) return setError('En az bir öğrenci seçin ya da "Tüm sınıf"ı seçin.');
      payloadForm = { ...f, assigneeIds: ids };
    }
    setBusy(true);
    try {
      await onSubmit(toPayload(payloadForm));
    } catch (err) {
      setError(getErrorMessage(err));
      setFieldErrors(Object.fromEntries(getErrorDetails(err).map((d) => [d.path, d.message])));
      setBusy(false);
    }
  };

  const FieldError = ({ name }) =>
    fieldErrors[name] ? <p className="mt-1 text-xs text-red-600">{fieldErrors[name]}</p> : null;

  return (
    <form
      onSubmit={submit}
      className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 md:grid-cols-2"
      data-testid="assignment-form"
    >
      <div className="md:col-span-2">
        <label className="label" htmlFor="akind">
          Tür
        </label>
        <select
          id="akind"
          className="input md:!w-72"
          value={f.kind}
          onChange={set('kind')}
          disabled={f.isPublished}
          data-testid="assignment-kind"
        >
          <option value="file">Dosya teslimi</option>
          <option value="quiz">Quiz / Test</option>
        </select>
        {f.kind === 'quiz' && (
          <p className="mt-1 text-xs text-slate-500">
            Soruları oluşturduktan sonra ödev satırındaki &quot;Quiz&quot; düğmesiyle girersiniz. Soru puanlarının
            toplamı azami puana eşit olmalı.
          </p>
        )}
      </div>
      <div>
        <label className="label" htmlFor="atitle">
          Başlık
        </label>
        <input
          id="atitle"
          required
          maxLength={200}
          className="input"
          value={f.title}
          onChange={set('title')}
          data-testid="assignment-title-input"
        />
        <FieldError name="title" />
      </div>
      <div>
        <label className="label" htmlFor="adue">
          Son teslim
        </label>
        <input
          id="adue"
          type="datetime-local"
          required
          className="input"
          value={f.dueAt}
          onChange={set('dueAt')}
          data-testid="assignment-due-input"
        />
        <FieldError name="dueAt" />
      </div>
      <div className="md:col-span-2">
        <label className="label" htmlFor="adesc">
          Açıklama
        </label>
        <textarea id="adesc" rows={3} className="input" value={f.description} onChange={set('description')} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="aweight">
            Ağırlık
          </label>
          <input
            id="aweight"
            type="number"
            min="1"
            required
            className="input"
            value={f.weight}
            onChange={set('weight')}
          />
          <FieldError name="weight" />
        </div>
        <div>
          <label className="label" htmlFor="amaxp">
            Azami puan
          </label>
          <input
            id="amaxp"
            type="number"
            min="1"
            required
            className="input"
            value={f.maxPoints}
            onChange={set('maxPoints')}
          />
          <FieldError name="maxPoints" />
        </div>
      </div>
      {f.kind !== 'quiz' && (
        <>
          <div>
            <label className="label" htmlFor="amax">
              Maksimum dosya boyutu (MB)
            </label>
            <input
              id="amax"
              type="number"
              min="0.1"
              max="50"
              step="0.1"
              required
              className="input"
              value={f.maxSizeMB}
              onChange={set('maxSizeMB')}
            />
            <FieldError name="maxFileSizeBytes" />
          </div>
          <div className="md:col-span-2">
            <span className="label">İzin verilen dosya türleri</span>
            <div className="flex flex-wrap gap-2">
              {EXTENSIONS.map((ext) => (
                <label
                  key={ext}
                  className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium ${
                    f.allowedExtensions.includes(ext)
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="hidden"
                    checked={f.allowedExtensions.includes(ext)}
                    onChange={() => toggleExt(ext)}
                  />
                  .{ext}
                </label>
              ))}
            </div>
          </div>
        </>
      )}
      <div>
        <label className="label" htmlFor="apolicy">
          Süre geçince
        </label>
        <select id="apolicy" className="input" value={f.latePolicy} onChange={set('latePolicy')}>
          <option value="closed">Teslim kapanır</option>
          <option value="penalty">Cezalı geç teslim kabul edilir</option>
        </select>
      </div>
      {f.latePolicy === 'penalty' ? (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="awindow">
              Geç teslim penceresi (saat)
            </label>
            <input
              id="awindow"
              type="number"
              min="1"
              required
              className="input"
              value={f.lateWindowHours}
              onChange={set('lateWindowHours')}
            />
            <FieldError name="lateWindowHours" />
          </div>
          <div>
            <label className="label" htmlFor="apenalty">
              Ceza (%)
            </label>
            <input
              id="apenalty"
              type="number"
              min="0"
              max="100"
              required
              className="input"
              value={f.latePenaltyPercent}
              onChange={set('latePenaltyPercent')}
            />
            <FieldError name="latePenaltyPercent" />
          </div>
        </div>
      ) : (
        <div />
      )}
      <label className="flex items-center gap-2 text-sm md:col-span-2">
        <input type="checkbox" checked={f.missingCountsAsZero} onChange={set('missingCountsAsZero')} />
        Teslim edilmeyen ödev ortalamada 0 sayılsın
      </label>
      {f.kind !== 'quiz' && (
        <div className="md:col-span-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.isGroup}
              onChange={set('isGroup')}
              data-testid="assignment-group-toggle"
            />
            Grup ödevi
          </label>
          {f.isGroup && (
            <p className="mt-1 text-xs text-slate-500">
              Grubun herhangi bir üyesi grup adına teslim eder; not grubun tüm üyelerine geçer. Grupları ödev
              listesindeki &quot;Gruplar&quot; düğmesiyle oluşturun. Teslim alındıktan sonra bu ayar değiştirilemez.
            </p>
          )}
          <FieldError name="isGroup" />
        </div>
      )}

      {f.assignMode && (
        <div className="space-y-2 md:col-span-2" data-testid="assignment-assignees">
          <span className="label">Atanan</span>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="assignMode"
                checked={f.assignMode === 'all'}
                onChange={() => setF({ ...f, assignMode: 'all' })}
                data-testid="assign-all"
              />
              Tüm sınıf
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="assignMode"
                checked={f.assignMode === 'selected'}
                onChange={() => setF({ ...f, assignMode: 'selected' })}
                data-testid="assign-selected"
              />
              Seçili öğrenciler
            </label>
          </div>
          {f.assignMode === 'selected' &&
            (studentsError ? (
              <p className="text-xs text-red-600">{studentsError}</p>
            ) : students === null ? (
              <p className="text-xs text-slate-500">Öğrenciler yükleniyor…</p>
            ) : students.length === 0 ? (
              <p className="text-xs text-slate-500">Derse kayıtlı öğrenci yok.</p>
            ) : (
              <div>
                <ul
                  className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2"
                  data-testid="assignee-list"
                >
                  {students.map((s) => (
                    <li key={s.id}>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={f.assigneeIds.includes(s.id)}
                          onChange={() => toggleStudent(s.id)}
                          data-testid={`assignee-${s.id}`}
                        />
                        <span>{s.fullName}</span>
                        <span className="text-xs text-slate-400">{s.email}</span>
                      </label>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-slate-500">
                  {f.assigneeIds.filter((id) => students.some((s) => s.id === id)).length} öğrenci seçildi. Ödevi
                  yalnızca seçilen öğrenciler görür ve teslim eder.
                </p>
              </div>
            ))}
          <FieldError name="assigneeIds" />
        </div>
      )}

      {!f.isPublished && (
        <div className="space-y-2 md:col-span-2" data-testid="assignment-schedule">
          <span className="label">Yayın zamanı</span>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.scheduleEnabled}
              onChange={set('scheduleEnabled')}
              data-testid="assignment-schedule-toggle"
            />
            Belirli bir zamanda otomatik yayınla
          </label>
          {f.scheduleEnabled ? (
            <div>
              <input
                id="aschedule"
                type="datetime-local"
                required
                aria-label="Yayın zamanı"
                className="input md:!w-72"
                value={f.scheduledPublishAt}
                onChange={set('scheduledPublishAt')}
                data-testid="assignment-schedule-input"
              />
              <p className="mt-1 text-xs text-slate-500">
                Ödev bu zamanda yayına alınır ve öğrencilere bildirim gider. O zamana kadar taslak kalır.
              </p>
              <FieldError name="scheduledPublishAt" />
            </div>
          ) : (
            <p className="text-xs text-slate-500">Taslak olarak kalır; &quot;Yayınla&quot; ile elle yayınlarsınız.</p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 md:col-span-2">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-2 md:col-span-2">
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Vazgeç
        </button>
        <button className="btn btn-primary" disabled={busy} data-testid="assignment-submit">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
