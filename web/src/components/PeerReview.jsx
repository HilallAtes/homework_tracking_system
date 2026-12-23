import { useCallback, useEffect, useState } from 'react';
import { Download, Loader2, Shuffle, Users } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { fmtDate, toLocalInput } from '../lib/format';

/* Akran değerlendirmesi (Canvas "Peer reviews" / Moodle "Workshop").
 * Biçimlendiricidir: akran puanları nota ve ortalamaya girmez. */

const DAY = 24 * 3600e3;

const scoreText = (r, mode) => {
  if (r.score == null) return '—';
  return mode === 'rubric' ? `${r.score} puan` : `${r.score}/5`;
};

/* Gönderilmiş bir değerlendirmenin rubrik dökümü */
function RubricScores({ criteria, scores }) {
  if (!scores?.length) return null;
  const byId = new Map(criteria.map((c) => [c.id, c]));
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
      {scores.map((s) => (
        <li key={s.criterionId}>
          <span className="font-medium">{byId.get(s.criterionId)?.title ?? 'Ölçüt'}</span>: {s.points}
          {byId.get(s.criterionId) && ` / ${byId.get(s.criterionId).maxPoints}`}
          {s.comment && ` — ${s.comment}`}
        </li>
      ))}
    </ul>
  );
}

/* Tek bir değerlendirme görevi: dosyayı indir, puan/yorum ya da rubrikle değerlendir */
function ReviewTask({ task, mode, criteria, canReview, onSaved }) {
  const [score, setScore] = useState(task.score ?? '');
  const [comment, setComment] = useState(task.comment ?? '');
  const [points, setPoints] = useState(() =>
    Object.fromEntries((task.rubricScores ?? []).map((s) => [s.criterionId, String(s.points)])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload =
        mode === 'rubric'
          ? {
              comment,
              rubricScores: criteria.map((c) => ({ criterionId: c.id, points: Number(points[c.id] ?? '') })),
            }
          : { score: Number(score), comment };
      const { review } = await services.submitPeerReview(task.id, payload);
      toast('success', 'Değerlendirmeniz kaydedildi.');
      onSaved?.(review);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const incomplete =
    mode === 'rubric' ? criteria.some((c) => points[c.id] === undefined || points[c.id] === '') : score === '';

  return (
    <li className="space-y-2 py-3" data-testid="peer-task">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-sm">
          <p className="font-medium">{task.label}</p>
          {task.submission.file ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline"
              onClick={() =>
                services
                  .downloadSubmissionFile(task.submission.file.id, task.submission.file.originalName)
                  .catch((err) => toast('error', getErrorMessage(err)))
              }
              data-testid="peer-download"
            >
              <Download className="h-3.5 w-3.5" /> {task.submission.file.originalName}
            </button>
          ) : (
            <span className="text-xs text-slate-400">dosya yok</span>
          )}
        </div>
        {task.submittedAt ? (
          <span className="badge bg-emerald-100 text-emerald-700" data-testid="peer-task-done">
            Gönderildi • {scoreText(task, mode)}
          </span>
        ) : (
          <span className="badge bg-amber-100 text-amber-700">Bekliyor</span>
        )}
      </div>
      {canReview ? (
        <form onSubmit={save} className="space-y-2">
          {mode === 'rubric' ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {criteria.map((c) => (
                <label key={c.id} className="text-xs text-slate-600">
                  {c.title} (en fazla {c.maxPoints})
                  <input
                    type="number"
                    className="input mt-1"
                    min={0}
                    max={c.maxPoints}
                    step="0.5"
                    value={points[c.id] ?? ''}
                    onChange={(e) => setPoints((p) => ({ ...p, [c.id]: e.target.value }))}
                    data-testid={`peer-criterion-${c.id}`}
                  />
                </label>
              ))}
            </div>
          ) : (
            <label className="block text-xs text-slate-600">
              Puan (1–5)
              <select
                className="input mt-1 !w-auto"
                value={score}
                onChange={(e) => setScore(e.target.value)}
                data-testid="peer-score"
              >
                <option value="">Seçin</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          <textarea
            className="input"
            rows={2}
            maxLength={2000}
            placeholder="Yorumunuz (güçlü yönler, geliştirilebilecekler)..."
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            data-testid="peer-comment"
          />
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button className="btn btn-primary !py-1" disabled={busy || incomplete} data-testid="peer-submit">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {task.submittedAt ? 'Güncelle' : 'Gönder'}
          </button>
        </form>
      ) : (
        task.comment && <p className="whitespace-pre-line text-sm text-slate-600">{task.comment}</p>
      )}
    </li>
  );
}

/* Öğrencinin ödev sayfasındaki "Akran değerlendirmesi" kartı: görevler ve aldığı değerlendirmeler */
export function PeerReviewStudentCard({ assignmentId }) {
  const [tasks, setTasks] = useState(null);
  const [received, setReceived] = useState(null);

  const load = useCallback(async () => {
    try {
      const [t, r] = await Promise.all([
        services.getPeerReviewTasks(assignmentId),
        services.getReceivedPeerReviews(assignmentId),
      ]);
      setTasks(t);
      setReceived(r);
    } catch {
      // Yüklenemezse kart gösterilmez; sayfanın geri kalanı etkilenmez
      setTasks(null);
    }
  }, [assignmentId]);

  useEffect(() => {
    load();
  }, [load]);

  if (!tasks?.enabled) return null;
  const { settings, mode, criteria = [], canReview, items } = tasks;

  return (
    <div className="card space-y-3" data-testid="peer-review-card">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Users className="h-5 w-5 text-indigo-500" /> Akran değerlendirmesi
        </h2>
        <p className="text-xs text-slate-500">
          Son tarih: {fmtDate(settings.reviewDueAt)} • {settings.anonymous ? 'Anonim' : 'Adlar görünür'} •{' '}
          {mode === 'rubric' ? 'Rubrikle değerlendirilir' : '1–5 puan ve yorum'} • Notunuza etki etmez.
        </p>
      </div>

      <div>
        <h3 className="text-sm font-semibold">Değerlendirmeniz gereken teslimler</h3>
        {items.length === 0 ? (
          <p className="py-2 text-sm text-slate-500" data-testid="peer-no-tasks">
            {settings.distributedAt
              ? 'Size değerlendirme görevi atanmadı.'
              : 'Görevler teslim tarihinden sonra dağıtılacak.'}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((t) => (
              <ReviewTask key={t.id} task={t} mode={mode} criteria={criteria} canReview={canReview} onSaved={load} />
            ))}
          </ul>
        )}
        {!canReview && items.length > 0 && <p className="text-xs text-slate-500">Değerlendirme süresi doldu.</p>}
      </div>

      {received && (
        <div data-testid="peer-received">
          <h3 className="text-sm font-semibold">Tesliminize gelen değerlendirmeler</h3>
          {received.items.length === 0 ? (
            <p className="py-2 text-sm text-slate-500">Henüz değerlendirme gelmedi.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {received.items.map((r) => (
                <li key={r.id} className="py-2 text-sm" data-testid="peer-received-item">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.label}</span>
                    <span className="badge bg-indigo-100 text-indigo-700">{scoreText(r, received.mode)}</span>
                    <span className="text-xs text-slate-400">{fmtDate(r.submittedAt)}</span>
                  </p>
                  <RubricScores criteria={received.criteria ?? []} scores={r.rubricScores} />
                  {r.comment && <p className="mt-1 whitespace-pre-line text-slate-600">{r.comment}</p>}
                </li>
              ))}
            </ul>
          )}
          {received.pending > 0 && (
            <p className="text-xs text-slate-500">{received.pending} değerlendirme henüz gönderilmedi.</p>
          )}
        </div>
      )}
    </div>
  );
}

/* Eğitmen: ayarlar, "Dağıt" ve tüm değerlendirmelerin özeti (TeacherGrading) */
export function PeerReviewPanel({ assignment }) {
  const [info, setInfo] = useState(null); // { eligible, hasRubric, settings }
  const [overview, setOverview] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await services.getPeerReviewSettings(assignment.id);
      setInfo(res);
      const s = res.settings;
      setForm({
        reviewsPerStudent: s?.reviewsPerStudent ?? 2,
        anonymous: s?.anonymous ?? true,
        reviewDueAt: toLocalInput(s?.reviewDueAt ?? new Date(assignment.dueAt).getTime() + 7 * DAY),
        useRubric: s?.useRubric ?? false,
      });
      setOverview(s ? await services.getPeerReviewOverview(assignment.id) : null);
    } catch {
      setInfo(null);
    }
  }, [assignment.id, assignment.dueAt]);

  useEffect(() => {
    load();
  }, [load]);

  if (!info?.eligible || !form) return null;
  const enabled = Boolean(info.settings);

  const run = async (fn, message) => {
    setBusy(true);
    setError('');
    try {
      const res = await fn();
      if (message) toast('success', typeof message === 'function' ? message(res) : message);
      await load();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const save = (e) => {
    e.preventDefault();
    run(
      () =>
        services.savePeerReviewSettings(assignment.id, {
          reviewsPerStudent: Number(form.reviewsPerStudent),
          anonymous: form.anonymous,
          reviewDueAt: new Date(form.reviewDueAt).toISOString(),
          useRubric: info.hasRubric && form.useRubric,
        }),
      enabled ? 'Akran değerlendirmesi ayarları kaydedildi.' : 'Akran değerlendirmesi açıldı.',
    );
  };

  const disable = () => {
    if (!window.confirm('Akran değerlendirmesi kapatılsın mı? Tüm görevler ve değerlendirmeler silinir.')) return;
    run(() => services.disablePeerReview(assignment.id), 'Akran değerlendirmesi kapatıldı.');
  };

  const distribute = () =>
    run(
      () => services.distributePeerReviews(assignment.id),
      (r) => (r.created > 0 ? `${r.created} değerlendirme görevi dağıtıldı.` : 'Dağıtılacak yeni görev yok.'),
    );

  const set = (k) => (e) =>
    setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  return (
    <div className="card space-y-4" data-testid="peer-review-panel">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Users className="h-5 w-5 text-indigo-500" /> Akran değerlendirmesi
        </h2>
        <p className="text-xs text-slate-500">
          Teslim tarihinden sonra (ya da “Dağıt” ile hemen) teslim yapan her öğrenciye başka öğrencilerin teslimleri
          atanır. Akran puanları nota girmez.
        </p>
      </div>

      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2" data-testid="peer-settings-form">
        <label className="text-sm">
          Öğrenci başına değerlendirme
          <select
            className="input mt-1"
            value={form.reviewsPerStudent}
            onChange={set('reviewsPerStudent')}
            data-testid="peer-count"
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Değerlendirme son tarihi
          <input
            type="datetime-local"
            className="input mt-1"
            value={form.reviewDueAt}
            onChange={set('reviewDueAt')}
            data-testid="peer-due"
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.anonymous} onChange={set('anonymous')} data-testid="peer-anonymous" />
          Anonim (öğrenciler birbirinin adını görmez)
        </label>
        <label className={`flex items-center gap-2 text-sm ${info.hasRubric ? '' : 'text-slate-400'}`}>
          <input
            type="checkbox"
            checked={info.hasRubric && form.useRubric}
            disabled={!info.hasRubric}
            onChange={set('useRubric')}
            data-testid="peer-use-rubric"
          />
          Ödevin rubriğiyle değerlendirilsin{!info.hasRubric && ' (rubrik yok; 1–5 puan kullanılır)'}
        </label>
        {error && <p className="text-sm text-red-600 sm:col-span-2">{error}</p>}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button className="btn btn-primary" disabled={busy} data-testid="peer-save">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {enabled ? 'Kaydet' : 'Akran değerlendirmesini aç'}
          </button>
          {enabled && (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={distribute}
                disabled={busy || !assignment.isPublished}
                data-testid="peer-distribute"
              >
                <Shuffle className="h-4 w-4" /> Dağıt
              </button>
              <button type="button" className="btn btn-secondary" onClick={disable} disabled={busy}>
                Kapat
              </button>
            </>
          )}
        </div>
      </form>

      {enabled && overview && (
        <div className="space-y-2" data-testid="peer-overview">
          <p className="text-sm text-slate-600" data-testid="peer-stats">
            {info.settings.distributedAt
              ? `Dağıtıldı: ${fmtDate(info.settings.distributedAt)} • `
              : 'Henüz dağıtılmadı • '}
            {overview.stats.completedTasks}/{overview.stats.totalTasks} değerlendirme tamamlandı (%
            {overview.stats.completionRate})
          </p>
          {overview.students.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Öğrenci</th>
                    <th className="py-2 pr-4">Yaptığı</th>
                    <th className="py-2 pr-4">Aldığı</th>
                    <th className="py-2">Ort. akran puanı</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.students.map((s) => (
                    <tr key={s.student.id} data-testid="peer-student-row">
                      <td className="py-2 pr-4 font-medium">{s.student.fullName}</td>
                      <td className="py-2 pr-4">
                        {s.completed}/{s.assigned}
                      </td>
                      <td className="py-2 pr-4">{s.received}</td>
                      <td className="py-2">{s.averageReceived ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {overview.items.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-indigo-600">
                Tüm değerlendirmeler ({overview.items.length})
              </summary>
              <ul className="mt-2 divide-y divide-slate-100">
                {overview.items.map((r) => (
                  <li key={r.id} className="py-2" data-testid="peer-overview-item">
                    <p>
                      <span className="font-medium">{r.reviewer.fullName}</span> →{' '}
                      <span className="font-medium">{r.author.fullName}</span>{' '}
                      {r.submittedAt ? (
                        <span className="badge bg-emerald-100 text-emerald-700">{scoreText(r, overview.mode)}</span>
                      ) : (
                        <span className="badge bg-amber-100 text-amber-700">Bekliyor</span>
                      )}
                    </p>
                    <RubricScores criteria={overview.criteria ?? []} scores={r.rubricScores} />
                    {r.comment && <p className="whitespace-pre-line text-slate-600">{r.comment}</p>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
