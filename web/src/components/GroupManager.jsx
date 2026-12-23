import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Shuffle, Trash2, UserMinus, X } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';

/* Grup ödevinin grupları (eğitmen): elle grup oluşturma, üye ekleme/çıkarma, silme ve
 * "rastgele N kişilik gruplar oluştur". Uçlar: /api/assignments/:id/groups */
export default function GroupManager({ assignment, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState([]);
  const [size, setSize] = useState(3);
  const [replace, setReplace] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await services.getAssignmentGroups(assignment.id));
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }, [assignment.id]);

  useEffect(() => {
    load();
  }, [load]);

  // İşlemi çalıştırır, hata olursa bildirir, sonra listeyi yeniler
  const run = async (fn, success) => {
    setBusy(true);
    try {
      await fn();
      if (success) toast('success', success);
      await load();
      return true;
    } catch (e) {
      toast('error', getErrorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const createGroup = async (e) => {
    e.preventDefault();
    const ok = await run(
      () => services.createAssignmentGroup(assignment.id, { name: name.trim(), memberIds: picked }),
      'Grup oluşturuldu.',
    );
    if (ok) {
      setName('');
      setPicked([]);
    }
  };

  const setMembers = (group, memberIds) =>
    run(() => services.updateAssignmentGroup(assignment.id, group.id, { memberIds }));

  const togglePick = (id) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4" data-testid="group-manager">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Gruplar — {assignment.title}</h3>
        <button type="button" className="btn btn-secondary !px-2 !py-1 text-xs" onClick={onClose} aria-label="Kapat">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!data ? (
        !error && <p className="text-sm text-slate-500">Yükleniyor…</p>
      ) : !data.isGroup ? (
        <p className="text-sm text-slate-500">
          Bu ödev grup ödevi değil. Önce ödevi düzenleyip &quot;Grup ödevi&quot;ni işaretleyin.
        </p>
      ) : (
        <>
          {data.groups.length === 0 ? (
            <p className="text-sm text-slate-500">Henüz grup yok.</p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2" data-testid="group-list">
              {data.groups.map((g) => (
                <li key={g.id} className="rounded-lg border border-slate-200 bg-white p-3" data-testid="group-item">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium">
                      {g.name} <span className="text-xs text-slate-500">({g.members.length} üye)</span>
                    </p>
                    <div className="flex items-center gap-2">
                      {g.submissionCount > 0 && (
                        <span className="badge bg-emerald-100 text-emerald-700">{g.submissionCount} teslim</span>
                      )}
                      <button
                        type="button"
                        className="text-red-600 disabled:opacity-40"
                        disabled={busy || g.submissionCount > 0}
                        title={g.submissionCount > 0 ? 'Teslim yapmış grup silinemez' : 'Grubu sil'}
                        aria-label={`${g.name} grubunu sil`}
                        onClick={() =>
                          window.confirm(`"${g.name}" grubu silinsin mi?`) &&
                          run(() => services.deleteAssignmentGroup(assignment.id, g.id), 'Grup silindi.')
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <ul className="mt-2 space-y-1 text-sm">
                    {g.members.map((m) => (
                      <li key={m.id} className="flex items-center justify-between gap-2">
                        <span>{m.fullName}</span>
                        <button
                          type="button"
                          className="text-slate-400 hover:text-red-600"
                          disabled={busy}
                          aria-label={`${m.fullName} gruptan çıkar`}
                          onClick={() =>
                            setMembers(
                              g,
                              g.members.filter((x) => x.id !== m.id).map((x) => x.id),
                            )
                          }
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  {data.ungroupedStudents.length > 0 && (
                    <select
                      className="input mt-2 !py-1 text-xs"
                      value=""
                      disabled={busy}
                      aria-label={`${g.name} grubuna öğrenci ekle`}
                      onChange={(e) =>
                        e.target.value && setMembers(g, [...g.members.map((x) => x.id), Number(e.target.value)])
                      }
                    >
                      <option value="">+ Öğrenci ekle…</option>
                      {data.ungroupedStudents.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName}
                        </option>
                      ))}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          )}

          <p className="text-xs text-slate-500" data-testid="ungrouped-info">
            {data.ungroupedStudents.length === 0
              ? 'Tüm öğrenciler bir grupta.'
              : `Grupsuz öğrenciler (teslim yapamaz): ${data.ungroupedStudents.map((s) => s.fullName).join(', ')}`}
          </p>

          <form onSubmit={createGroup} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
            <p className="text-sm font-medium">Yeni grup</p>
            <input
              className="input"
              placeholder="Grup adı"
              maxLength={100}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="Grup adı"
              data-testid="group-name-input"
            />
            {data.ungroupedStudents.length > 0 && (
              <div className="flex flex-wrap gap-3">
                {data.ungroupedStudents.map((s) => (
                  <label key={s.id} className="flex items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      checked={picked.includes(s.id)}
                      onChange={() => togglePick(s.id)}
                      data-testid={`group-pick-${s.id}`}
                    />
                    {s.fullName}
                  </label>
                ))}
              </div>
            )}
            <button
              className="btn btn-primary !py-1 text-sm"
              disabled={busy || !name.trim()}
              data-testid="group-create"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Grup oluştur
            </button>
          </form>

          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3">
            <div>
              <label className="label" htmlFor={`gsize-${assignment.id}`}>
                Grup boyutu
              </label>
              <input
                id={`gsize-${assignment.id}`}
                type="number"
                min="2"
                max="50"
                className="input !w-24"
                value={size}
                onChange={(e) => setSize(e.target.value)}
                data-testid="group-random-size"
              />
            </div>
            <label className="flex items-center gap-1 pb-2 text-sm">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              Mevcut grupları silip herkesi yeniden dağıt
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              data-testid="group-random"
              onClick={() =>
                run(
                  () => services.createRandomGroups(assignment.id, Number(size), replace),
                  `Rastgele ${size} kişilik gruplar oluşturuldu.`,
                )
              }
            >
              <Shuffle className="h-4 w-4" /> Rastgele {size} kişilik gruplar oluştur
            </button>
          </div>
        </>
      )}
    </div>
  );
}
