import { NavLink } from 'react-router-dom';
import {
  Award,
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  LayoutDashboard,
  Library,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const LINKS = {
  student: [
    { to: '/courses', label: 'Derslerim', icon: BookOpen },
    { to: '/catalog', label: 'Ders Kataloğu', icon: Library },
    { to: '/calendar', label: 'Takvim', icon: CalendarDays },
    { to: '/report', label: 'Karnem', icon: BarChart3 },
    { to: '/badges', label: 'Rozetlerim', icon: Award },
    { to: '/notifications', label: 'Bildirimler', icon: Bell },
  ],
  instructor: [
    { to: '/dashboard', label: 'Genel Bakış', icon: LayoutDashboard },
    { to: '/courses', label: 'Derslerim', icon: BookOpen },
    { to: '/grading', label: 'Notlandırma', icon: ClipboardCheck },
    { to: '/calendar', label: 'Takvim', icon: CalendarDays },
    { to: '/notifications', label: 'Bildirimler', icon: Bell },
  ],
  admin: [
    { to: '/admin/users', label: 'Kullanıcılar', icon: Users },
    { to: '/courses', label: 'Tüm Dersler', icon: BookOpen },
    { to: '/notifications', label: 'Bildirimler', icon: Bell },
  ],
};

export default function Sidebar({ open, onClose }) {
  const { role } = useAuth();
  const links = LINKS[role] || [];

  return (
    <>
      {open && <div className="fixed inset-0 z-20 bg-slate-900/40 lg:hidden" onClick={onClose} aria-hidden="true" />}
      <aside
        className={`fixed inset-y-0 left-0 z-30 w-64 transform border-r border-slate-200 bg-white p-4 transition-transform lg:static lg:z-0 lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="mb-4 flex items-center justify-between lg:hidden">
          <span className="font-semibold text-indigo-700">Menü</span>
          <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Kapat">
            <X className="h-5 w-5" />
          </button>
        </div>
        <nav className="space-y-1">
          {links.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              data-testid={`nav-${to.replace(/\//g, '-').slice(1)}`}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              {label}
            </NavLink>
          ))}
        </nav>
      </aside>
    </>
  );
}
