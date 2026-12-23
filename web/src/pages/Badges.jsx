import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award } from 'lucide-react';
import { services, getErrorMessage } from '../api/client';
import BadgeIcon from '../components/BadgeIcon';
import Spinner from '../components/Spinner';
import { fmtDate } from '../lib/format';

// Öğrencinin "Rozetlerim" sayfası (GET /api/badges/me): kazanılan rozetler (sistem + ders rozetleri)
// ve henüz kazanılmamış sistem rozetleri, en yakın olunan dersteki ilerlemeyle.
export default function Badges() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    services
      .getMyBadges()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(getErrorMessage(e)));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-6" data-testid="badges-page">
      <div>
        <h1 className="text-2xl font-bold">Rozetlerim</h1>
        <p className="text-sm text-slate-500">
          Rozetler bazı başarılarda otomatik verilir; eğitmenleriniz de derslerinde rozet verebilir.
        </p>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!data && !error && <Spinner />}

      {data && (
        <>
          <section className="card">
            <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold">
              <Award className="h-5 w-5" /> Kazanılan rozetler ({data.earned.length})
            </h2>
            {data.earned.length === 0 ? (
              <p className="text-sm text-slate-500">Henüz rozetiniz yok. Aşağıdaki rozetleri kazanmaya çalışın!</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.earned.map((e) => (
                  <li
                    key={`${e.badge.id}-${e.course?.id ?? 0}`}
                    className="flex gap-3 rounded-lg border border-slate-200 p-3"
                    data-testid="earned-badge"
                  >
                    <BadgeIcon icon={e.badge.icon} color={e.badge.color} />
                    <div className="min-w-0">
                      <p className="font-medium">{e.badge.name}</p>
                      {e.badge.description && <p className="text-xs text-slate-500">{e.badge.description}</p>}
                      <p className="mt-1 text-xs text-slate-500">
                        {e.course && (
                          <Link to={`/courses/${e.course.id}`} className="font-medium text-indigo-600 hover:underline">
                            {e.course.code}
                          </Link>
                        )}
                        {e.course && ' • '}
                        {fmtDate(e.awardedAt)}
                        {e.awardedBy && ` • ${e.awardedBy.fullName}`}
                      </p>
                      {e.note && <p className="mt-1 text-xs italic text-slate-600">“{e.note}”</p>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {data.locked.length > 0 && (
            <section className="card">
              <h2 className="mb-3 text-lg font-semibold">Kazanılabilecek rozetler</h2>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.locked.map((l) => {
                  const p = l.progress;
                  const pct = p ? Math.round((p.current / p.target) * 100) : 0;
                  return (
                    <li
                      key={l.badge.id}
                      className="flex gap-3 rounded-lg border border-dashed border-slate-300 p-3"
                      data-testid="locked-badge"
                    >
                      <BadgeIcon icon={l.badge.icon} color={l.badge.color} locked />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-700">{l.badge.name}</p>
                        <p className="text-xs text-slate-500">{l.badge.description}</p>
                        {p && (
                          <div className="mt-2">
                            <div
                              className="h-1.5 overflow-hidden rounded-full bg-slate-100"
                              role="progressbar"
                              aria-label={`${l.badge.name} ilerlemesi`}
                              aria-valuemin={0}
                              aria-valuemax={p.target}
                              aria-valuenow={p.current}
                            >
                              <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct}%` }} />
                            </div>
                            <p className="mt-1 text-xs text-slate-500">
                              {p.course?.code && <span className="font-medium">{p.course.code}: </span>}
                              {p.hint}
                            </p>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
