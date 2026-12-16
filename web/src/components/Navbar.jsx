import { useEffect, useState } from 'react';
import { Database, GraduationCap, LogOut, Menu } from 'lucide-react';
import { ROLE_LABELS, useAuth } from '../context/AuthContext';
import { isMockMode } from '../api/client';

const ROLE_STYLES = {
  student: 'bg-emerald-100 text-emerald-700',
  teacher: 'bg-indigo-100 text-indigo-700',
  admin: 'bg-rose-100 text-rose-700',
};

export default function Navbar({ onMenuClick }) {
  const { user, logout } = useAuth();
  const [mock, setMock] = useState(isMockMode());

  useEffect(() => {
    const handler = () => setMock(isMockMode());
    window.addEventListener('app:mockmode', handler);
    return () => window.removeEventListener('app:mockmode', handler);
  }, []);

  const initials = (user?.name || '?')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 shadow-sm">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onMenuClick}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
          aria-label="Menüyü aç"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2 font-semibold text-indigo-700">
          <GraduationCap className="h-6 w-6" />
          <span className="hidden sm:inline">Ödev Takip Sistemi</span>
        </div>
        {mock && (
          <span
            className="badge gap-1 bg-amber-100 text-amber-700"
            title="Backend'e ulaşılamadı; örnek veriler kullanılıyor."
          >
            <Database className="h-3 w-3" /> Demo modu
          </span>
        )}
      </div>

      <div className="flex items-center gap-3">
        <div className="hidden text-right sm:block">
          <p className="text-sm font-medium leading-tight text-slate-800">{user?.name}</p>
          <p className="text-xs text-slate-500">{user?.email}</p>
        </div>
        <span className={`badge ${ROLE_STYLES[user?.role] || 'bg-slate-100 text-slate-600'}`}>
          {ROLE_LABELS[user?.role] || user?.role}
        </span>
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white">
          {initials}
        </div>
        <button
          type="button"
          onClick={logout}
          className="btn btn-secondary !px-3 !py-1.5"
          title="Çıkış yap"
        >
          <LogOut className="h-4 w-4" />
          <span className="hidden md:inline">Çıkış</span>
        </button>
      </div>
    </header>
  );
}