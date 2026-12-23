import { useCallback, useEffect, useState } from 'react';
import { Award, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import BadgeIcon, { BADGE_COLORS, BADGE_ICONS } from './BadgeIcon';
import { fmtDate } from '../lib/format';

// Ders rozetleri ("Rozetler"): eğitmen ders rozeti oluşturur/düzenler/siler, öğrencilere işaret
// listesiyle verir ve geri alır; sistem rozetlerini kimlerin kazandığını görür. Öğrenci dersteki
// rozetleri ve hangilerini kazandığını görür.

const NAME_MAX = 80;
const DESC_MAX = 500;
const NOTE_MAX = 500;
const emptyForm = { name: '', description: '', icon: 'award', color: 'indigo' };

function BadgeForm({ initial, onCancel, onSave }) {
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({ ...form, name: form.name.trim(), description: form.description.trim() });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
      data-testid="badge-form"
    >
      <div>
        <label className="label" htmlFor="badge-name">
          Rozet adı
        </label>
        <input
          id="badge-name"
          className="input"
          value={form.name}
          maxLength={NAME_MAX}
          onChange={(e) => set('name')(e.target.value)}
          required
        />
      </div>
      <div>
        <label className="label" htmlFor="badge-desc">
          Açıklama
        </label>
        <textarea
          id="badge-desc"
          className="input min-h-[60px]"
          value={form.description}
          maxLength={DESC_MAX}
          onChange={(e) => set('description')(e.target.value)}
        />
      </div>
      <div>
        <span className="label">Simge</span>
        <div className="flex flex-wrap gap-1">
          {Object.entries(BADGE_ICONS).map(([name, Icon]) => (
            <button
              key={name}
              type="button"
              aria-label={`Simge: ${name}`}
              aria-pressed={form.icon === name}
              onClick={() => set('icon')(name)}
              className={`rounded-lg p-2 ${
                form.icon === name ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
      </div>
      <div>
        <span className="label">Renk</span>
        <div className="flex flex-wrap gap-2">
          {Object.entries(BADGE_COLORS).map(([name, c]) => (
            <button
              key={name}
              type="button"
              aria-label={`Renk: ${c.label}`}
              aria-pressed={form.color === name}
              onClick={() => set('color')(name)}
              className={`h-7 w-7 rounded-full ${c.dot} ${form.color === name ? 'ring-2 ring-slate-800 ring-offset-2' : ''}`}
            />
          ))}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <BadgeIcon icon={form.icon} color={form.color} />
        <div className="flex-1" />
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Vazgeç
        </button>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={saving || !form.name.trim()}
          data-testid="save-badge"
        >
          Kaydet
        </button>
      </div>
    </form>
  );
}

// Eğitmen: öğrenci işaret listesiyle rozet verme
function AwardPanel({ badge, students, onClose, onAwarded }) {
  const owned = new Set(badge.awards.map((a) => a.student.id));
  const [selected, setSelected] = useState(() => new Set());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const toggle = (id) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async () => {
    setSaving(true);
    try {
      const res = await services.awardBadge(badge.id, [...selected], note.trim());
      toast('success', `Rozet ${res.awardedStudentIds.length} öğrenciye verildi.`);
      onAwarded();
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3" data-testid="award-panel">
      {students.length === 0 ? (
        <p className="text-sm text-slate-500">Bu derste öğrenci yok.</p>
      ) : (
        <ul className="grid gap-1 sm:grid-cols-2">
          {students.map((s) => (
            <li key={s.id}>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={owned.has(s.id) || selected.has(s.id)}
                  disabled={owned.has(s.id)}
                  onChange={() => toggle(s.id)}
                  aria-label={`${s.fullName} seç`}
                />
                <span className={owned.has(s.id) ? 'text-slate-400' : ''}>{s.fullName}</span>
                {owned.has(s.id) && <span className="text-xs text-slate-400">(sahip)</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
      <input
        className="input"
        placeholder="Not (isteğe bağlı)"
        aria-label="Rozet notu"
        value={note}
        maxLength={NOTE_MAX}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Kapat
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving || selected.size === 0}
          onClick={submit}
          data-testid="confirm-award"
        >
          Rozeti ver ({selected.size})
        </button>
      </div>
    </div>
  );
}

function Holders({ badge, canRevoke, onRevoke }) {
  if (badge.awards.length === 0) return <p className="mt-1 text-xs text-slate-400">Henüz kimse kazanmadı.</p>;
  return (
    <ul className="mt-2 flex flex-wrap gap-1">
      {badge.awards.map((a) => (
        <li
          key={a.student.id}
          className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs"
          title={a.note || fmtDate(a.awardedAt)}
        >
          {a.student.fullName}
          {canRevoke && (
            <button
              type="button"
              onClick={() => onRevoke(badge, a.student)}
              aria-label={`${a.student.fullName} rozetini geri al`}
              className="text-slate-400 hover:text-red-600"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function CourseBadges({ courseId, isInstructor, students = [] }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | badge
  const [awardFor, setAwardFor] = useState(null); // rozet id'si

  const load = useCallback(async () => {
    try {
      setItems((await services.getCourseBadges(courseId)).items);
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }, [courseId]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (form) => {
    try {
      if (editing === 'new') await services.createCourseBadge(courseId, form);
      else await services.updateBadge(editing.id, form);
      toast('success', editing === 'new' ? 'Rozet oluşturuldu.' : 'Rozet güncellendi.');
      setEditing(null);
      await load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const remove = async (badge) => {
    if (!window.confirm(`"${badge.name}" rozeti silinsin mi? Verilmiş rozetler de kaldırılır.`)) return;
    try {
      await services.deleteBadge(badge.id);
      toast('success', 'Rozet silindi.');
      await load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const revoke = async (badge, student) => {
    if (!window.confirm(`${student.fullName} öğrencisinden "${badge.name}" rozeti geri alınsın mı?`)) return;
    try {
      await services.revokeBadge(badge.id, student.id);
      await load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const recompute = async () => {
    try {
      const res = await services.recomputeCourseBadges(courseId);
      toast('success', res.awarded.length > 0 ? `${res.awarded.length} yeni rozet verildi.` : 'Yeni rozet yok.');
      await load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const system = items?.filter((b) => b.isSystem) ?? [];
  const course = items?.filter((b) => !b.isSystem) ?? [];

  const renderBadge = (b) => {
    const earned = !isInstructor && b.awards.length > 0;
    return (
      <li key={b.id} className="rounded-lg border border-slate-200 p-3" data-testid="course-badge">
        <div className="flex gap-3">
          <BadgeIcon icon={b.icon} color={b.color} locked={!isInstructor && !earned} />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {b.name}
              {isInstructor && <span className="badge bg-slate-100 text-slate-600">{b.awardCount} öğrenci</span>}
              {earned && <span className="badge bg-emerald-100 text-emerald-700">Kazandınız</span>}
            </p>
            {b.description && <p className="text-xs text-slate-500">{b.description}</p>}
            {earned && b.awards[0].note && <p className="mt-1 text-xs italic text-slate-600">“{b.awards[0].note}”</p>}
            {isInstructor && <Holders badge={b} canRevoke={!b.isSystem} onRevoke={revoke} />}
          </div>
          {isInstructor && !b.isSystem && (
            <div className="flex shrink-0 items-start gap-1">
              <button
                type="button"
                className="btn btn-secondary px-2 py-1 text-xs"
                onClick={() => setAwardFor(awardFor === b.id ? null : b.id)}
                data-testid="award-badge"
              >
                <Award className="h-4 w-4" /> Ver
              </button>
              <button
                type="button"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                onClick={() => setEditing(b)}
                aria-label={`${b.name} rozetini düzenle`}
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
                onClick={() => remove(b)}
                aria-label={`${b.name} rozetini sil`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
        {isInstructor && awardFor === b.id && (
          <AwardPanel
            badge={b}
            students={students}
            onClose={() => setAwardFor(null)}
            onAwarded={async () => {
              setAwardFor(null);
              await load();
            }}
          />
        )}
      </li>
    );
  };

  return (
    <div className="card" id="rozetler" data-testid="course-badges">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Award className="h-5 w-5" /> Rozetler
        </h2>
        {isInstructor && (
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={recompute}
              title="Sistem rozetlerini yeniden hesapla"
            >
              <RefreshCw className="h-4 w-4" /> Yeniden hesapla
            </button>
            {editing === null && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setEditing('new')}
                data-testid="new-badge"
              >
                <Plus className="h-4 w-4" /> Yeni rozet
              </button>
            )}
          </div>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {isInstructor && editing !== null && (
        <div className="mb-4">
          <BadgeForm
            key={editing === 'new' ? 'new' : editing.id}
            initial={
              editing === 'new'
                ? emptyForm
                : { name: editing.name, description: editing.description, icon: editing.icon, color: editing.color }
            }
            onCancel={() => setEditing(null)}
            onSave={save}
          />
        </div>
      )}

      {items && (
        <div className="space-y-4">
          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-600">Ders rozetleri</h3>
            {course.length === 0 ? (
              <p className="text-sm text-slate-500">
                {isInstructor ? 'Henüz ders rozeti oluşturmadınız.' : 'Bu derste henüz ders rozeti yok.'}
              </p>
            ) : (
              <ul className="grid gap-2 lg:grid-cols-2">{course.map(renderBadge)}</ul>
            )}
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-600">Otomatik rozetler</h3>
            <ul className="grid gap-2 lg:grid-cols-2">{system.map(renderBadge)}</ul>
          </section>
        </div>
      )}
    </div>
  );
}
