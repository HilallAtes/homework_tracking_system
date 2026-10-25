import { useEffect, useMemo, useState } from 'react';
import { Loader2, Search, Trash2 } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { ROLE_LABELS, useAuth } from '../context/AuthContext';

export default function AdminUsers() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    services
      .getUsers()
      .then(setUsers)
      .catch((e) => setError(getErrorMessage(e)))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter(
      (u) =>
        (roleFilter === 'all' || u.role === roleFilter) &&
        (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
    );
  }, [users, query, roleFilter]);

  const changeRole = async (u, role) => {
    setBusyId(u.id);
    try {
      const updated = await services.updateUserRole(u.id, role);
      setUsers((list) => list.map((x) => (x.id === u.id ? { ...x, ...updated } : x)));
      toast('success', `${u.name} artık "${ROLE_LABELS[role]}".`);
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (u) => {
    if (!window.confirm(`${u.name} kullanıcısını silmek istediğinize emin misiniz?`)) return;
    setBusyId(u.id);
    try {
      await services.deleteUser(u.id);
      setUsers((list) => list.filter((x) => x.id !== u.id));
      toast('success', 'Kullanıcı silindi.');
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const counts = users.reduce((acc, u) => ({ ...acc, [u.role]: (acc[u.role] || 0) + 1 }), {});

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Kullanıcı Yönetimi</h1>
        <p className="text-sm text-slate-500">Kullanıcıları ve rollerini yönetin.</p>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {['student', 'teacher', 'admin'].map((r) => (
          <div key={r} className="card !p-4">
            <p className="text-xs uppercase tracking-wide text-slate-500">{ROLE_LABELS[r]}</p>
            <p className="text-2xl font-bold">{counts[r] || 0}</p>
          </div>
        ))}
      </div>

      <div className="card space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              className="input !pl-9"
              placeholder="İsim veya e-posta ara..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select className="input sm:w-48" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="all">Tüm roller</option>
            <option value="student">Öğrenci</option>
            <option value="teacher">Eğitmen</option>
            <option value="admin">Yönetici</option>
          </select>
        </div>

        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-indigo-600" /></div>
        ) : error ? (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Ad Soyad</th>
                  <th className="py-2 pr-4">E-posta</th>
                  <th className="py-2 pr-4">Rol</th>
                  <th className="py-2 text-right">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((u) => {
                  const isSelf = u.id === me.id;
                  return (
                    <tr key={u.id}>
                      <td className="py-3 pr-4 font-medium">
                        {u.name} {isSelf && <span className="badge bg-slate-100 text-slate-600">Siz</span>}
                      </td>
                      <td className="py-3 pr-4 text-slate-600">{u.email}</td>
                      <td className="py-3 pr-4">
                        <select
                          className="input !w-36 !py-1"
                          value={u.role}
                          disabled={isSelf || busyId === u.id}
                          onChange={(e) => changeRole(u, e.target.value)}
                        >
                          <option value="student">Öğrenci</option>
                          <option value="teacher">Eğitmen</option>
                          <option value="admin">Yönetici</option>
                        </select>
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          className="btn btn-secondary !px-2 !py-1 text-red-600"
                          disabled={isSelf || busyId === u.id}
                          onClick={() => remove(u)}
                          title="Kullanıcıyı sil"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">Kullanıcı bulunamadı.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}