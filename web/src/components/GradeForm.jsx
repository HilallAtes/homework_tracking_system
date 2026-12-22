import { useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { getErrorDetails, getErrorMessage } from '../api/client';
import RubricGrid, { initialRubricValue, rubricTotal, toRubricScores, validateRubricValue } from './RubricGrid';

/* Not giriş formu (#20). 0 ≤ puan ≤ maxPoints, en fazla 2 ondalık (docs/api.md PUT /submissions/:id/grade).
 * Ödevin rubriği varsa (rubric = ölçüt dizisi) tek puan yerine ölçüt tablosu gösterilir ve toplam kendiliğinden hesaplanır.
 * onSave(points, rubricScores?) → Promise<{ grade, previousPoints }> */
export function validatePoints(value, maxPoints) {
  if (value === '' || value == null) return 'Puan girin.';
  const n = Number(value);
  if (Number.isNaN(n)) return 'Puan sayı olmalı.';
  if (n < 0 || n > maxPoints) return `Puan 0 ile ${maxPoints} arasında olmalı.`;
  if (Math.round(n * 100) !== n * 100) return 'En fazla 2 ondalık basamak girilebilir.';
  return null;
}

export default function GradeForm(props) {
  return props.rubric?.length > 0 ? <RubricGradeForm {...props} /> : <PointsGradeForm {...props} />;
}

const savedInfo = (res) => (res?.previousPoints != null ? `Güncellendi (önceki: ${res.previousPoints})` : 'Kaydedildi');

function RubricGradeForm({ rubric, initialRubricScores, onSave, disabled = false }) {
  const [value, setValue] = useState(() => initialRubricValue(rubric, initialRubricScores));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [info, setInfo] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setInfo('');
    setError('');
    const errs = validateRubricValue(rubric, value);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    try {
      const res = await onSave(rubricTotal(rubric, value), toRubricScores(rubric, value));
      setInfo(savedInfo(res));
    } catch (ex) {
      const detail = getErrorDetails(ex)[0];
      setError(detail?.message || getErrorMessage(ex, 'Not kaydedilemedi.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="w-full space-y-2 md:max-w-md" data-testid="grade-form">
      <RubricGrid criteria={rubric} value={value} onChange={setValue} errors={errors} disabled={disabled || saving} />
      <div className="flex items-center justify-end gap-2">
        {error && (
          <p className="text-xs text-red-600" role="alert" data-testid="grade-error">
            {error}
          </p>
        )}
        {info && (
          <p className="text-xs text-emerald-600" data-testid="grade-info">
            {info}
          </p>
        )}
        <button className="btn btn-primary !px-3 !py-2" disabled={disabled || saving} data-testid="grade-save">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Rubrikle kaydet
        </button>
      </div>
    </form>
  );
}

function PointsGradeForm({ initialPoints, maxPoints, onSave, disabled = false }) {
  const [value, setValue] = useState(initialPoints ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [info, setInfo] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setInfo('');
    const err = validatePoints(value, maxPoints);
    if (err) return setError(err);
    setError('');
    setSaving(true);
    try {
      const res = await onSave(Number(value));
      setInfo(savedInfo(res));
    } catch (ex) {
      const detail = getErrorDetails(ex).find((d) => d.path === 'points');
      setError(detail?.message || getErrorMessage(ex, 'Not kaydedilemedi.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-wrap items-start gap-2" data-testid="grade-form">
      <div>
        <div className="flex items-center gap-1">
          <input
            type="number"
            step="0.01"
            min="0"
            max={maxPoints}
            className="input !w-24"
            value={value}
            disabled={disabled || saving}
            onChange={(e) => setValue(e.target.value)}
            aria-label="Puan"
            data-testid="grade-input"
          />
          <span className="text-xs text-slate-500">/ {maxPoints}</span>
        </div>
        {error && (
          <p className="mt-1 text-xs text-red-600" role="alert" data-testid="grade-error">
            {error}
          </p>
        )}
        {info && (
          <p className="mt-1 text-xs text-emerald-600" data-testid="grade-info">
            {info}
          </p>
        )}
      </div>
      <button
        className="btn btn-primary !px-3 !py-2"
        disabled={disabled || saving}
        aria-label="Notu kaydet"
        data-testid="grade-save"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
      </button>
    </form>
  );
}
