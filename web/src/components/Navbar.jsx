import { useNavigate } from 'react-router-dom';
import { GraduationCap, LogOut, Menu } from 'lucide-react';
import { ROLE_LABELS, useAuth } from '../context/AuthContext';
import NotificationBell from './NotificationBell';

const ROLE_STYLES = {
  student: 'bg-emerald-100 text-emerald-700',
  instructor: 'bg-indigo-100 text-indigo-700',
  admin: 'bg-rose-100 text-rose-700',
};

export default function Navbar({ onMenuClick }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  // Çıkışta /login'e "geri dön" bilgisi taşınmaz; sonraki kullanıcı kendi ana sayfasına gider
  const signOut = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const initials = (user?.fullName || '?')
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 shadow-sm sm:px-4">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={onMenuClick}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
          aria-label="Menüyü aç"
          data-testid="menu-toggle"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2 font-semibold text-indigo-700">
          <GraduationCap className="h-6 w-6 shrink-0" />
          <span className="hidden sm:inline">Ödev Takip Sistemi</span>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <NotificationBell />
        <div className="hidden text-right md:block">
          <p className="text-sm font-medium leading-tight text-slate-800" data-testid="user-name">
            {user?.fullName}
          </p>
          <p className="text-xs text-slate-500">{user?.email}</p>
        </div>
        <span
          className={`badge hidden sm:inline-flex ${ROLE_STYLES[user?.role] || 'bg-slate-100 text-slate-600'}`}
          data-testid="user-role"
        >
          {ROLE_LABELS[user?.role] || user?.role}
        </span>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white">
          {initials}
        </div>
        <button
          type="button"
          onClick={signOut}
          className="btn btn-secondary !px-3 !py-1.5"
          title="Çıkış yap"
          data-testid="logout"
        >
          <LogOut className="h-4 w-4" />
          <span className="hidden md:inline">Çıkış</span>
        </button>
      </div>
    </header>
  );
}
