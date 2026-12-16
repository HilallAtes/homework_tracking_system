import { useEffect, useState } from 'react';
import { Loader2, TimerReset, X } from 'lucide-react';
import { getErrorMessage } from '../api/client';

const toLocalInput = (d) => {
  const date = new Date(d);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

/**
 * onSave(newDueAtISO) → POST /api/assignments/:id/extensions. Aynı öğrenciye tekrar
 * gönderilirse önceki ek sürenin yerine geçer (sunucu ek süre silmeyi desteklemez).
 */
export default function ExtensionModal({
  open,
  onClose,
  onSave,
  studentName,
  assignmentTitle,
  deadline,
  currentExtension,
}) {
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      const base = Math.max(Date.now(), new Date(deadline).getTime());
      setValue(toLocalInput(currentExtension || base + 24 * 3600e3));
      setError('');
      setSaving(false);
    }
  }, [open, currentExtension, deadline]);

  if (!open) return null;

  const addDays = (days) => {
    const base = Math.max(Date.now(), new Date(deadline).getTime());
    setValue(toLocalInput(base + days * 24 * 3600e3));
  };

  const submit = async (until) => {
    setError('');
    if (new Date(until).getTime() <= Date.now()) {
      setError('Ek süre bitiş tarihi gelecekte olmalıdır.');
      return;
    }
    if (new Date(until).getTime() <= new Date(deadline).getTime()) {
      setError('Ek süre, ödevin genel teslim tarihinden sonra olmalıdır.');
      return;
    }
    setSaving(true);
    try {
      await onSave(until);
    } catch (e) {
      setError(getErrorMessage(e, 'Ek süre kaydedilemedi.'));
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      data-testid="extension-modal"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between">
          <div className="flex items-center gap-2">
            <TimerReset className="h-5 w-5 text-indigo-600" />
            <h2 className="text-lg font-semibold">Ek Süre Tanı</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 hover:bg-slate-100" aria-label="Kapat">
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mb-1 text-sm text-slate-600">
          <span className="font-medium">{studentName}</span> için <span className="font-medium">{assignmentTitle}</span>
        </p>
        <p className="mb-4 text-xs text-slate-500">Genel son teslim: {new Date(deadline).toLocaleString('tr-TR')}</p>

        <label className="label" htmlFor="ext-until">
          Yeni son teslim tarihi (bu öğrenci için)
        </label>
        <input
          id="ext-until"
          type="datetime-local"
          className="input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />

        <div className="mt-3 flex flex-wrap gap-2">
          {[1, 3, 7].map((d) => (
            <button key={d} type="button" className="btn btn-secondary !px-3 !py-1 text-xs" onClick={() => addDays(d)}>
              +{d} gün
            </button>
          ))}
        </div>

        {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              Vazgeç
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || !value}
              onClick={() => submit(new Date(value).toISOString())}
              data-testid="extension-save"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Kaydet
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
