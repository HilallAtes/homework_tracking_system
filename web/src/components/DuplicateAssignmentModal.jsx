import { useEffect, useState } from 'react';
import { Copy, Loader2, X } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import { toLocalInput } from '../lib/format';
import CourseSelect from './CourseSelect';

// Kaynağın teslim tarihi geçmişse varsayılan yeni tarih bir hafta sonrası
const defaultDue = (dueAt) => {
  const due = new Date(dueAt).getTime();
  return toLocalInput(due > Date.now() ? due : Date.now() + 7 * 24 * 3600e3);
};

/**
 * "Ödevi kopyala" penceresi. courses: eğitmenin dersleri (hedef ders seçimi).
 * onSave({ courseId, dueAt, title }) → POST /api/assignments/:id/duplicate
 */
export default function DuplicateAssignmentModal({ open, assignment, courses, onClose, onSave }) {
  const [courseId, setCourseId] = useState(null);
  const [dueAt, setDueAt] = useState('');
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open && assignment) {
      setCourseId(assignment.courseId);
      setDueAt(defaultDue(assignment.dueAt));
      setTitle(assignment.title);
      setError('');
      setSaving(false);
    }
  }, [open, assignment]);

  if (!open || !assignment) return null;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!title.trim()) return setError('Başlık boş olamaz.');
    if (!(new Date(dueAt).getTime() > Date.now())) return setError('Son teslim tarihi gelecekte olmalı.');
    setSaving(true);
    try {
      await onSave({ courseId, dueAt: new Date(dueAt).toISOString(), title: title.trim() });
    } catch (err) {
      setError(getErrorMessage(err, 'Ödev kopyalanamadı.'));
      setSaving(false);
    }
  };

  // Ders listesi henüz gelmediyse en azından kaynak ders seçili görünsün
  const options = courses.length > 0 ? courses : [{ id: assignment.courseId, code: '', name: 'Bu ders' }];

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      data-testid="duplicate-modal"
    >
      <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <Copy className="h-5 w-5 text-indigo-600" />
            <h2 className="text-lg font-semibold">Ödevi kopyala</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 hover:bg-slate-100" aria-label="Kapat">
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-sm text-slate-600">
          Ayarlar ve yönerge dosyaları yeni bir <span className="font-medium">taslak</span> ödeve kopyalanır. Teslimler
          ve notlar kopyalanmaz.
        </p>

        <div>
          <span className="label">Hedef ders</span>
          <CourseSelect courses={options} value={courseId} onChange={setCourseId} />
        </div>
        <div>
          <label className="label" htmlFor="dup-title">
            Başlık
          </label>
          <input
            id="dup-title"
            className="input"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            data-testid="duplicate-title"
          />
        </div>
        <div>
          <label className="label" htmlFor="dup-due">
            Yeni son teslim
          </label>
          <input
            id="dup-due"
            type="datetime-local"
            className="input"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
            data-testid="duplicate-due"
          />
        </div>

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Vazgeç
          </button>
          <button className="btn btn-primary" disabled={saving || !dueAt} data-testid="duplicate-save">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Kopyala
          </button>
        </div>
      </form>
    </div>
  );
}
