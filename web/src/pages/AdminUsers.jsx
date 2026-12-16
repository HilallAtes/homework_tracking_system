import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { ROLE_LABELS, useAuth } from '../context/AuthContext';
import Spinner from '../components/Spinner';
import { fmtDate } from '../lib/format';

const PAGE_SIZE = 20;

/* Admin kullanıcı yönetimi: GET /api/admin/users (filtre + sayfalama), rol ve aktiflik değişikliği.
 * Hesaplar silinmez; pasifleştirilir (docs/api.md). */
export default function AdminUsers() {
  const { user: me } = useAuth();
  const [data, setData] = useState({ items: [], total: 0, page: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, pageSize: PAGE_SIZE };
      if (search) params.q = search;
      if (role) params.role = role;
      if (status) params.status = status;
      setData(await services.getUsers(params));
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [page, search, role, status]);

  useEffect(() => {
    load();
  }, [load]);

  const replace = (u) => setData((d) => ({ ...d, items: d.items.map((x) => (x.id === u.id ? u : x)) }));

  const changeRole = async (u, newRole) => {
    setBusyId(u.id);
    try {
      const { user } = await services.setUserRole(u.id, newRole);
      replace(user);
      toast('success', `${u.fullName} artık "${ROLE_LABELS[newRole]}".`);
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const toggleActive = async (u) => {
    const next = !u.isActive;
    if (!next && !window.confirm(`${u.fullName} pasifleştirilsin mi? Giriş yapamaz, verileri korunur.`)) return;
    setBusyId(u.id);
    try {
      const { user } = await services.setUserStatus(u.id, next);
      replace(user);
      toast('success', `${u.fullName} ${next ? 'aktifleştirildi' : 'pasifleştirildi'}.`);
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));

  return (
    <div className="space-y-6" data-testid="admin-users">
      <div>
        <h1 className="text-2xl font-bold">Kullanıcılar</h1>
        <p className="text-sm text-slate-500">
          Rol atayın ya da hesapları pasifleştirin. Eğitmen hesabı burada rol değiştirilerek açılır.
        </p>
      </div>

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setSearch(q.trim());
        }}
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            className="input !pl-9"
            placeholder="Ad veya e-posta ara"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            data-testid="user-search"
          />
        </div>
        <select
          className="input sm:!w-40"
          value={role}
          onChange={(e) => {
            setPage(1);
            setRole(e.target.value);
          }}
          aria-label="Rol filtresi"
        >
          <option value="">Tüm roller</option>
          <option value="student">Öğrenci</option>
          <option value="instructor">Eğitmen</option>
          <option value="admin">Yönetici</option>
        </select>
        <select
          className="input sm:!w-36"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
          aria-label="Durum filtresi"
        >
          <option value="">Tüm durumlar</option>
          <option value="active">Aktif</option>
          <option value="inactive">Pasif</option>
        </select>
        <button className="btn btn-primary">Ara</button>
      </form>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {loading ? (
        <Spinner />
      ) : (
        <div className="card overflow-x-auto !p-0">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Ad Soyad</th>
                <th className="px-4 py-2">E-posta</th>
                <th className="px-4 py-2">Rol</th>
                <th className="px-4 py-2">Durum</th>
                <th className="px-4 py-2">Kayıt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((u) => {
                const self = u.id === me?.id;
                return (
                  <tr key={u.id} data-testid="user-row">
                    <td className="px-4 py-2 font-medium">
                      {u.fullName}
                      {self && <span className="ml-1 text-xs text-slate-400">(siz)</span>}
                    </td>
                    <td className="px-4 py-2 text-slate-600">{u.email}</td>
                    <td className="px-4 py-2">
                      <select
                        className="input !w-32 !py-1"
                        value={u.role}
                        disabled={self || busyId === u.id}
                        onChange={(e) => changeRole(u, e.target.value)}
                        aria-label={`${u.fullName} rolü`}
                        data-testid="user-role-select"
                      >
                        <option value="student">Öğrenci</option>
                        <option value="instructor">Eğitmen</option>
                        <option value="admin">Yönetici</option>
                      </select>
                    </td>
                    <td className="px-4 py-2">
                      <button
                        type="button"
                        disabled={self || busyId === u.id}
                        onClick={() => toggleActive(u)}
                        className={`badge cursor-pointer disabled:cursor-not-allowed ${u.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}
                        title={u.isActive ? 'Pasifleştir' : 'Aktifleştir'}
                        data-testid="user-status-toggle"
                      >
                        {u.isActive ? 'Aktif' : 'Pasif'}
                      </button>
                    </td>
                    <td className="px-4 py-2 text-xs text-slate-500">{fmtDate(u.createdAt)}</td>
                  </tr>
                );
              })}
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Kullanıcı bulunamadı.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-between text-sm text-slate-600">
        <span>Toplam {data.total} kullanıcı</span>
        <div className="flex items-center gap-2">
          <button
            className="btn btn-secondary !px-2 !py-1"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            aria-label="Önceki sayfa"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span>
            {page} / {pages}
          </span>
          <button
            className="btn btn-secondary !px-2 !py-1"
            disabled={page >= pages}
            onClick={() => setPage((p) => p + 1)}
            aria-label="Sonraki sayfa"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
