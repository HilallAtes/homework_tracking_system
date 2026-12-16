import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { services } from '../api/client';

// Üst menüdeki zil: okunmamış bildirim sayısı. Sayfa değişince, 60 sn'de bir
// ve bildirim sayfası okundu işaretlediğinde ('notifications:changed') tazelenir.
export default function NotificationBell() {
  const [count, setCount] = useState(0);
  const { pathname } = useLocation();

  const refresh = useCallback(() => {
    services
      .getNotifications({ unread: true, pageSize: 1 })
      .then((r) => setCount(r.unreadCount ?? 0))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh, pathname]);

  useEffect(() => {
    const t = setInterval(refresh, 60000);
    window.addEventListener('notifications:changed', refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener('notifications:changed', refresh);
    };
  }, [refresh]);

  return (
    <Link
      to="/notifications"
      className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100"
      aria-label={`Bildirimler${count ? ` (${count} okunmamış)` : ''}`}
      data-testid="notification-bell"
    >
      <Bell className="h-5 w-5" />
      {count > 0 && (
        <span
          className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white"
          data-testid="notification-count"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Link>
  );
}
