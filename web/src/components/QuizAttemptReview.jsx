import { useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { formatAnswer } from './QuizTaker';

/* Eğitmen: bir quiz denemesinin soru bazında incelemesi. Objektif sorular otomatik puanlanır;
 * açık uçlu sorulara puan verilir ve not yeniden hesaplanır (taslak not taslak kalır,
 * "Kaydet ve geri ver" öğrenciye açar). */
export default function QuizAttemptReview({ assignmentId, attempt, onSaved }) {
  const manualIds = attempt.results.filter((r) => r.needsManual).map((r) => r.id);
  const [points, setPoints] = useState(() =>
    Object.fromEntries(
      attempt.results
        .filter((r) => r.needsManual)
        .map((r) => [r.id, r.awardedPoints == null ? '' : String(r.awardedPoints)]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const returned = Boolean(attempt.grade?.returnedAt);
  const canGrade = attempt.status === 'submitted' && attempt.isLatest;

  const save = async (returnNow) => {
    setError('');
    const scores = [];
    for (const r of attempt.results.filter((x) => x.needsManual)) {
      const v = points[r.id];
      if (v === '' || v == null) continue;
      const n = Number(v);
      if (Number.isNaN(n) || n < 0 || n > r.points)
        return setError(`${r.position}. soru için puan 0–${r.points} olmalı.`);
      scores.push({ questionId: r.id, points: n });
    }
    if (scores.length === 0) return setError('Puan girin.');
    setBusy(true);
    try {
      await services.setQuizManualPoints(assignmentId, attempt.id, scores, { returnNow });
      toast('success', returnNow ? 'Puanlar kaydedildi ve not geri verildi.' : 'Puanlar kaydedildi.');
      await onSaved?.();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2" data-testid="quiz-attempt-review">
      <p className="text-xs text-slate-500">
        {attempt.attemptNo}. deneme • otomatik {attempt.autoPoints ?? 0} + elle {attempt.manualPoints} puan
        {attempt.needsReview && (
          <span className="badge ml-2 bg-amber-100 text-amber-700" data-testid="quiz-needs-review">
            İnceleme bekliyor
          </span>
        )}
      </p>
      <ol className="space-y-2">
        {attempt.results.map((r) => (
          <li key={r.id} className="rounded-lg border border-slate-200 p-2 text-sm">
            <div className="flex items-start justify-between gap-2">
              <p className="font-medium">
                {r.position}. {r.prompt}
              </p>
              {!r.needsManual && (
                <span className="badge shrink-0 bg-slate-100 text-slate-700">
                  {r.awardedPoints} / {r.points}
                </span>
              )}
            </div>
            <p className="mt-1 flex items-center gap-1 text-slate-600">
              {!r.needsManual &&
                (r.awardedPoints >= r.points ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <XCircle className="h-4 w-4 text-red-500" />
                ))}
              <span className="whitespace-pre-line">Cevap: {formatAnswer(r, r.answer)}</span>
            </p>
            {r.correct != null && (
              <p className="text-xs text-emerald-700">
                {r.needsManual ? 'Örnek cevap' : 'Doğru cevap'}: {formatAnswer(r, r.correct)}
              </p>
            )}
            {r.needsManual && (
              <label className="mt-1 flex items-center gap-2 text-xs">
                Puan
                <input
                  type="number"
                  min="0"
                  max={r.points}
                  step="0.01"
                  className="input !w-24"
                  value={points[r.id]}
                  disabled={!canGrade || busy}
                  onChange={(e) => setPoints((p) => ({ ...p, [r.id]: e.target.value }))}
                  data-testid={`manual-points-${r.id}`}
                />
                / {r.points}
              </label>
            )}
          </li>
        ))}
      </ol>
      {manualIds.length > 0 && canGrade && (
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="btn btn-secondary !py-1 text-xs"
            onClick={() => save(false)}
            disabled={busy}
            data-testid="manual-save"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Kaydet
          </button>
          {!returned && (
            <button
              type="button"
              className="btn btn-primary !py-1 text-xs"
              onClick={() => save(true)}
              disabled={busy}
              data-testid="manual-save-return"
            >
              Kaydet ve geri ver
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
