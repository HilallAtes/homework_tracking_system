import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, ChevronLeft, ChevronRight } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { useAuth } from '../context/AuthContext';
import Spinner from '../components/Spinner';
import { fmtDate } from '../lib/format';

const PAGE_SIZE = 20;
const KIND_LABELS = {
  assignment_published: 'Yeni ödev',
  grade_posted: 'Not girildi',
  deadline_reminder: 'Teslim hatırlatması',
  announcement: 'Duyuru',
  material_posted: 'Yeni materyal',
  private_comment: 'Özel yorum',
  badge_awarded: 'Yeni rozet',
};

/* Bildirim merkezi (#21): GET /api/notifications, okundu işaretleme. */
export default function Notifications() {
  const { role } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState({ items: [], total: 0, unreadCount: 0 });
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, pageSize: PAGE_SIZE };
      if (onlyUnread) params.unread = true;
      setData(await services.getNotifications(params));
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [page, onlyUnread]);

  useEffect(() => {
    load();
  }, [load]);

  const changed = () => window.dispatchEvent(new Event('notifications:changed'));

  const markRead = async (n) => {
    if (n.isRead) return;
    await services.markNotificationRead(n.id);
    changed();
  };

  // Bildirime tıklanınca relatedId'ye göre yönlendir (docs/api.md): ödev bildirimi → ödev, not → ödev listesi,
  // duyuru → dersin duyurular bölümü, materyal → dersin materyaller bölümü (relatedId ders id'sidir),
  // özel yorum → öğrencide ödev sayfası, eğitmende notlandırma ekranı (relatedId ödev id'sidir),
  // rozet → öğrencinin Rozetlerim sayfası
  const open = async (n) => {
    try {
      await markRead(n);
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
    if (n.kind === 'announcement' && n.relatedId) {
      navigate(`/courses/${n.relatedId}#duyurular`);
    } else if (n.kind === 'material_posted' && n.relatedId) {
      navigate(`/courses/${n.relatedId}#materyaller`);
    } else if (n.kind === 'private_comment' && n.relatedId) {
      // Özel yorum: öğrenci ödev sayfasına, eğitmen notlandırma ekranına gider (relatedId ödev id'si)
      navigate(role === 'student' ? `/assignments/${n.relatedId}` : `/grading/${n.relatedId}`);
    } else if (role === 'student' && (n.kind === 'assignment_published' || n.kind === 'deadline_reminder')) {
      navigate(`/assignments/${n.relatedId}`);
    } else if (role === 'student' && n.kind === 'grade_posted') {
      navigate('/report');
    } else if (role === 'student' && n.kind === 'badge_awarded') {
      navigate('/badges');
    } else {
      load();
    }
  };

  const markAll = async () => {
    try {
      const { updated } = await services.markAllNotificationsRead();
      toast('success', `${updated} bildirim okundu olarak işaretlendi.`);
      changed();
      load();
    } catch (e) {
      toast('error', getErrorMessage(e));
    }
  };

  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="notifications">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Bildirimler</h1>
          <p className="text-sm text-slate-500">{data.unreadCount} okunmamış bildirim</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={onlyUnread}
              onChange={(e) => {
                setPage(1);
                setOnlyUnread(e.target.checked);
              }}
            />
            Yalnızca okunmamışlar
          </label>
          <button
            className="btn btn-secondary"
            onClick={markAll}
            disabled={data.unreadCount === 0}
            data-testid="mark-all-read"
          >
            <CheckCheck className="h-4 w-4" /> Tümünü okundu yap
          </button>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {loading ? (
        <Spinner />
      ) : data.items.length === 0 ? (
        <div className="card py-12 text-center text-slate-500">
          <Bell className="mx-auto mb-3 h-10 w-10 text-slate-300" />
          Bildirim yok.
        </div>
      ) : (
        <ul className="card divide-y divide-slate-100 !p-0">
          {data.items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => open(n)}
                className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50 ${n.isRead ? '' : 'bg-indigo-50/50'}`}
                data-testid="notification-item"
              >
                <span
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.isRead ? 'bg-transparent' : 'bg-indigo-600'}`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs text-slate-500">
                    {KIND_LABELS[n.kind] || n.kind} • {fmtDate(n.createdAt)}
                  </span>
                  <span
                    className={`block break-words text-sm ${n.isRead ? 'text-slate-600' : 'font-medium text-slate-800'}`}
                  >
                    {n.title}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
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
      )}
    </div>
  );
}
