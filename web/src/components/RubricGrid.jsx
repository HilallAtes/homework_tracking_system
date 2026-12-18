/* Rubrik puanlama tablosu: her ölçüt için düzey seçimi ya da elle puan + isteğe bağlı yorum.
 * Toplam kendiliğinden hesaplanır; sunucu da aynı toplamı not olarak kaydeder
 * (docs/api.md PUT /submissions/:id/grade, rubricScores).
 * value: { [criterionId]: { points: string|number, comment: string } } */

const toCents = (v) => Math.round(Number(v) * 100);

// Boş başlangıç değeri ya da mevcut notun ölçüt puanlarından durum
export function initialRubricValue(criteria, rubricScores = []) {
  const byId = new Map(rubricScores.map((s) => [s.criterionId, s]));
  return Object.fromEntries(
    criteria.map((c) => {
      const s = byId.get(c.id);
      return [c.id, { points: s ? String(s.points) : '', comment: s?.comment ?? '' }];
    }),
  );
}

// Girilen puanların toplamı (boş/geçersiz alanlar 0 sayılır), 2 ondalık
export function rubricTotal(criteria, value) {
  const cents = criteria.reduce((sum, c) => {
    const n = Number(value[c.id]?.points);
    return sum + (value[c.id]?.points === '' || Number.isNaN(n) ? 0 : toCents(n));
  }, 0);
  return cents / 100;
}

// Ölçüt başına hata metni; hata yoksa boş nesne
export function validateRubricValue(criteria, value) {
  const errors = {};
  for (const c of criteria) {
    const raw = value[c.id]?.points;
    const n = Number(raw);
    if (raw === '' || raw == null) errors[c.id] = 'Puan girin.';
    else if (Number.isNaN(n)) errors[c.id] = 'Puan sayı olmalı.';
    else if (n < 0 || n > c.maxPoints) errors[c.id] = `0 ile ${c.maxPoints} arasında olmalı.`;
    else if (Math.abs(n * 100 - toCents(n)) > 1e-6) errors[c.id] = 'En fazla 2 ondalık.';
  }
  return errors;
}

// Durum → API gövdesindeki rubricScores dizisi
export function toRubricScores(criteria, value) {
  return criteria.map((c) => ({
    criterionId: c.id,
    points: Number(value[c.id].points),
    comment: (value[c.id].comment || '').trim(),
  }));
}

export default function RubricGrid({ criteria, value, onChange, errors = {}, disabled = false }) {
  const update = (id, patch) => onChange({ ...value, [id]: { ...value[id], ...patch } });
  const total = rubricTotal(criteria, value);
  const max = criteria.reduce((s, c) => s + toCents(c.maxPoints), 0) / 100;

  return (
    <div className="space-y-3" data-testid="rubric-grid">
      {criteria.map((c) => {
        const current = value[c.id] || { points: '', comment: '' };
        return (
          <div key={c.id} className="rounded-lg border border-slate-200 p-3" data-testid="rubric-row">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">{c.title}</p>
                {c.description && <p className="text-xs text-slate-500">{c.description}</p>}
              </div>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={c.maxPoints}
                  className="input !w-20"
                  value={current.points}
                  disabled={disabled}
                  onChange={(e) => update(c.id, { points: e.target.value })}
                  aria-label={`${c.title} puanı`}
                  data-testid="rubric-points"
                />
                <span className="text-xs text-slate-500">/ {c.maxPoints}</span>
              </div>
            </div>
            {c.levels.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label={`${c.title} düzeyleri`}>
                {c.levels.map((l, i) => {
                  const selected = current.points !== '' && toCents(current.points) === toCents(l.points);
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={disabled}
                      onClick={() => update(c.id, { points: String(l.points) })}
                      aria-pressed={selected}
                      className={`rounded-full border px-2.5 py-0.5 text-xs ${
                        selected
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
                      }`}
                      data-testid="rubric-level"
                    >
                      {l.label} ({l.points})
                    </button>
                  );
                })}
              </div>
            )}
            <input
              className="input mt-2 !py-1 text-xs"
              placeholder="Ölçüt yorumu (isteğe bağlı)"
              maxLength={1000}
              value={current.comment}
              disabled={disabled}
              onChange={(e) => update(c.id, { comment: e.target.value })}
              aria-label={`${c.title} yorumu`}
            />
            {errors[c.id] && (
              <p className="mt-1 text-xs text-red-600" role="alert" data-testid="rubric-error">
                {errors[c.id]}
              </p>
            )}
          </div>
        );
      })}
      <p className="text-right text-sm" data-testid="rubric-total">
        Toplam: <b>{total}</b> / {max}
      </p>
    </div>
  );
}
