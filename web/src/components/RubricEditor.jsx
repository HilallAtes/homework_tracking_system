import { useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, X } from 'lucide-react';
import { services, getErrorDetails, getErrorMessage, toast } from '../api/client';
import Spinner from './Spinner';

/* Dereceli puanlama anahtarı (rubrik) düzenleyici — eğitmen.
 * Ölçütlerin azami puanları toplamı ödevin azami puanına eşit olmalıdır (docs/api.md PUT /assignments/:id/rubric).
 * Rubrikle not girildikten sonra rubrik değiştirilemez; bu durumda salt okunur gösterilir. */

const emptyCriterion = () => ({ title: '', description: '', maxPoints: '', levels: [] });
const toCents = (v) => Math.round(Number(v) * 100);

const fromRubric = (criteria) =>
  criteria.map((c) => ({
    title: c.title,
    description: c.description,
    maxPoints: String(c.maxPoints),
    levels: c.levels.map((l) => ({ label: l.label, points: String(l.points) })),
  }));

// Form durumu → PUT gövdesindeki criteria dizisi
export function toRubricPayload(rows) {
  return rows.map((c) => ({
    title: c.title.trim(),
    description: c.description.trim(),
    maxPoints: Number(c.maxPoints),
    levels: c.levels.map((l) => ({ label: l.label.trim(), points: Number(l.points) })),
  }));
}

// İstemci tarafı ön denetim; ilk hata metnini döner (son karar sunucuda)
export function rubricEditorIssue(rows, maxPoints) {
  if (rows.length === 0) return null;
  for (const [i, c] of rows.entries()) {
    const n = i + 1;
    if (!c.title.trim()) return `${n}. ölçütün başlığı boş olamaz.`;
    if (!(Number(c.maxPoints) > 0)) return `${n}. ölçütün puanı 0'dan büyük olmalı.`;
    for (const l of c.levels) {
      if (!l.label.trim()) return `${n}. ölçütte düzey adı boş olamaz.`;
      if (l.points === '' || Number.isNaN(Number(l.points)) || Number(l.points) < 0) {
        return `${n}. ölçütte düzey puanı geçersiz.`;
      }
      if (toCents(l.points) > toCents(c.maxPoints)) return `${n}. ölçütte düzey puanı ölçüt puanını aşamaz.`;
    }
  }
  const total = rows.reduce((s, c) => s + toCents(c.maxPoints), 0) / 100;
  if (toCents(total) !== toCents(maxPoints)) {
    return `Ölçüt puanlarının toplamı (${total}) ödevin azami puanına (${maxPoints}) eşit olmalı.`;
  }
  return null;
}

export default function RubricEditor({ assignment, onClose }) {
  const [rows, setRows] = useState([]);
  const [inUse, setInUse] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    services
      .getRubric(assignment.id)
      .then(({ rubric }) => {
        if (!alive) return;
        setRows(fromRubric(rubric.criteria));
        setInUse(rubric.inUse);
      })
      .catch((e) => alive && setError(getErrorMessage(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [assignment.id]);

  const setRow = (i, patch) => setRows((cur) => cur.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const setLevel = (i, k, patch) =>
    setRow(i, { levels: rows[i].levels.map((l, j) => (j === k ? { ...l, ...patch } : l)) });

  const save = async (criteriaRows) => {
    setError('');
    const issue = rubricEditorIssue(criteriaRows, assignment.maxPoints);
    if (issue) return setError(issue);
    setBusy(true);
    try {
      const { rubric } = await services.saveRubric(assignment.id, toRubricPayload(criteriaRows));
      setRows(fromRubric(rubric.criteria));
      toast('success', rubric.criteria.length ? 'Rubrik kaydedildi.' : 'Rubrik kaldırıldı.');
    } catch (e) {
      const detail = getErrorDetails(e)[0];
      setError(detail ? `${getErrorMessage(e)}: ${detail.message}` : getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const total = rows.reduce((s, c) => s + (Number(c.maxPoints) > 0 ? toCents(c.maxPoints) : 0), 0) / 100;
  const readOnly = inUse || busy;

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4" data-testid="rubric-editor">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Dereceli puanlama anahtarı (rubrik) — {assignment.title}</h3>
        <button type="button" className="btn btn-secondary !px-2 !py-1" onClick={onClose} aria-label="Kapat">
          <X className="h-4 w-4" />
        </button>
      </div>
      {loading ? (
        <Spinner />
      ) : (
        <>
          {inUse && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700">
              Bu rubrikle not girildi; ölçütler artık değiştirilemez.
            </p>
          )}
          {rows.length === 0 && (
            <p className="text-sm text-slate-500">
              Rubrik yok. Ölçüt ekleyerek notlandırmayı ölçüt bazında yapabilirsiniz.
            </p>
          )}
          {rows.map((c, i) => (
            <div
              key={i}
              className="space-y-2 rounded-lg border border-slate-200 bg-white p-3"
              data-testid="rubric-criterion"
            >
              <div className="flex flex-wrap items-start gap-2">
                <input
                  className="input min-w-0 flex-1"
                  placeholder="Ölçüt başlığı"
                  maxLength={200}
                  value={c.title}
                  disabled={readOnly}
                  onChange={(e) => setRow(i, { title: e.target.value })}
                  aria-label={`${i + 1}. ölçüt başlığı`}
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className="input !w-24"
                  placeholder="Puan"
                  value={c.maxPoints}
                  disabled={readOnly}
                  onChange={(e) => setRow(i, { maxPoints: e.target.value })}
                  aria-label={`${i + 1}. ölçüt puanı`}
                />
                <button
                  type="button"
                  className="btn btn-secondary !px-2 !py-2 text-red-600"
                  disabled={readOnly}
                  onClick={() => setRows(rows.filter((_, j) => j !== i))}
                  aria-label={`${i + 1}. ölçütü sil`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <textarea
                rows={2}
                className="input text-xs"
                placeholder="Açıklama (isteğe bağlı)"
                maxLength={1000}
                value={c.description}
                disabled={readOnly}
                onChange={(e) => setRow(i, { description: e.target.value })}
                aria-label={`${i + 1}. ölçüt açıklaması`}
              />
              <div className="space-y-1">
                <p className="text-xs font-medium text-slate-600">Performans düzeyleri (isteğe bağlı)</p>
                {c.levels.map((l, k) => (
                  <div key={k} className="flex items-center gap-2">
                    <input
                      className="input min-w-0 flex-1 !py-1 text-xs"
                      placeholder="Düzey adı (ör. Mükemmel)"
                      maxLength={100}
                      value={l.label}
                      disabled={readOnly}
                      onChange={(e) => setLevel(i, k, { label: e.target.value })}
                      aria-label={`${i + 1}. ölçüt ${k + 1}. düzey adı`}
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="input !w-20 !py-1 text-xs"
                      placeholder="Puan"
                      value={l.points}
                      disabled={readOnly}
                      onChange={(e) => setLevel(i, k, { points: e.target.value })}
                      aria-label={`${i + 1}. ölçüt ${k + 1}. düzey puanı`}
                    />
                    <button
                      type="button"
                      className="text-slate-400 hover:text-red-600"
                      disabled={readOnly}
                      onClick={() => setRow(i, { levels: c.levels.filter((_, j) => j !== k) })}
                      aria-label={`${i + 1}. ölçüt ${k + 1}. düzeyi sil`}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                {!readOnly && c.levels.length < 10 && (
                  <button
                    type="button"
                    className="text-xs text-indigo-600 hover:underline"
                    onClick={() => setRow(i, { levels: [...c.levels, { label: '', points: '' }] })}
                  >
                    + Düzey ekle
                  </button>
                )}
              </div>
            </div>
          ))}

          <p className="text-sm" data-testid="rubric-editor-total">
            Toplam: <b>{total}</b> / {assignment.maxPoints}
          </p>
          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          {!inUse && (
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setRows([...rows, emptyCriterion()])}
                data-testid="rubric-add-criterion"
              >
                <Plus className="h-4 w-4" /> Ölçüt ekle
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => save(rows)}
                data-testid="rubric-save"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {rows.length === 0 ? 'Rubriği kaldır' : 'Rubriği kaydet'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
