import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { services, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import Spinner from '../components/Spinner';
import CalendarFeedCard from '../components/CalendarFeedCard';
import { fmtDate } from '../lib/format';
import {
  WEEKDAYS,
  addMonths,
  buildMonthGrid,
  dayKey,
  eventLink,
  eventStyle,
  fmtTime,
  gridRange,
  groupByDay,
  monthTitle,
  startOfMonth,
} from '../lib/calendar';

const DAY = 24 * 3600 * 1000;
const UPCOMING_DAYS = 14;
const MAX_PER_DAY = 3;

function eventTitle(ev) {
  return ev.type === 'publish' ? `Yayın: ${ev.title}` : ev.title;
}

/* Takvim: kullanıcının derslerindeki teslim tarihleri (ay görünümü), yaklaşanlar ve .ics aboneliği */
export default function Calendar() {
  const { role } = useAuth();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [events, setEvents] = useState([]);
  const [upcoming, setUpcoming] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const { from, to } = gridRange(month);
    setLoading(true);
    services
      .getCalendar(from.toISOString(), to.toISOString())
      .then((res) => {
        if (cancelled) return;
        setEvents(res.items);
        setError('');
      })
      .catch((e) => !cancelled && setError(getErrorMessage(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [month]);

  useEffect(() => {
    const now = new Date();
    services
      .getCalendar(now.toISOString(), new Date(now.getTime() + UPCOMING_DAYS * DAY).toISOString())
      .then((res) => setUpcoming(res.items))
      .catch(() => setUpcoming([]));
  }, []);

  const days = useMemo(() => buildMonthGrid(month), [month]);
  const byDay = useMemo(() => groupByDay(events), [events]);
  const todayKey = dayKey(new Date());

  return (
    <div className="mx-auto max-w-6xl space-y-6" data-testid="calendar-page">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <CalendarDays className="h-6 w-6 text-indigo-600" /> Takvim
          </h1>
          <p className="text-sm text-slate-500">
            {role === 'student'
              ? 'Kayıtlı olduğunuz derslerin teslim tarihleri (ek süreler dahil).'
              : 'Derslerinizin teslim tarihleri, taslaklar ve zamanlanmış yayınlar.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-secondary !px-2"
            onClick={() => setMonth((m) => addMonths(m, -1))}
            aria-label="Önceki ay"
            data-testid="calendar-prev"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[9rem] text-center font-semibold capitalize" data-testid="calendar-month">
            {monthTitle(month)}
          </span>
          <button
            type="button"
            className="btn btn-secondary !px-2"
            onClick={() => setMonth((m) => addMonths(m, 1))}
            aria-label="Sonraki ay"
            data-testid="calendar-next"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setMonth(startOfMonth(new Date()))}
            data-testid="calendar-today"
          >
            Bugün
          </button>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section className="card overflow-x-auto !p-0">
          <div className="grid min-w-[42rem] grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-medium text-slate-500">
            {WEEKDAYS.map((d) => (
              <div key={d} className="py-2">
                {d}
              </div>
            ))}
          </div>
          {loading ? (
            <Spinner small />
          ) : (
            <div className="grid min-w-[42rem] grid-cols-7" data-testid="calendar-grid">
              {days.map((d) => {
                const key = dayKey(d);
                const items = byDay.get(key) || [];
                const inMonth = d.getMonth() === month.getMonth();
                const showAll = expanded === key;
                const visible = showAll ? items : items.slice(0, MAX_PER_DAY);
                return (
                  <div
                    key={key}
                    className={`min-h-[6.5rem] border-b border-r border-slate-100 p-1.5 ${inMonth ? '' : 'bg-slate-50/70'}`}
                    data-testid={`calendar-day-${key}`}
                  >
                    <div
                      className={`mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs ${
                        key === todayKey
                          ? 'bg-indigo-600 font-semibold text-white'
                          : inMonth
                            ? 'text-slate-700'
                            : 'text-slate-400'
                      }`}
                    >
                      {d.getDate()}
                    </div>
                    <div className="space-y-1">
                      {visible.map((ev) => {
                        const style = eventStyle(ev, role);
                        return (
                          <Link
                            key={ev.id}
                            to={eventLink(ev, role)}
                            title={`${ev.courseCode} • ${eventTitle(ev)} • ${fmtTime(ev.at)} • ${style.label}`}
                            className={`block truncate rounded px-1.5 py-0.5 text-[11px] font-medium leading-tight hover:opacity-80 ${style.className}`}
                            data-testid="calendar-event"
                          >
                            {fmtTime(ev.at)} {eventTitle(ev)}
                          </Link>
                        );
                      })}
                      {items.length > MAX_PER_DAY && (
                        <button
                          type="button"
                          className="text-[11px] text-indigo-600 hover:underline"
                          onClick={() => setExpanded(showAll ? null : key)}
                        >
                          {showAll ? 'Daha az' : `+${items.length - MAX_PER_DAY} daha`}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <aside className="space-y-6">
          <section className="card space-y-3" data-testid="calendar-upcoming">
            <h2 className="flex items-center gap-2 font-semibold">
              <CalendarClock className="h-5 w-5 text-indigo-600" /> Yaklaşanlar
              <span className="text-xs font-normal text-slate-500">({UPCOMING_DAYS} gün)</span>
            </h2>
            {upcoming.length === 0 ? (
              <p className="text-sm text-slate-500">Önümüzdeki {UPCOMING_DAYS} günde teslim tarihi yok.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {upcoming.map((ev) => {
                  const style = eventStyle(ev, role);
                  return (
                    <li key={ev.id} className="py-2">
                      <Link
                        to={eventLink(ev, role)}
                        className="block hover:text-indigo-700"
                        data-testid="upcoming-item"
                      >
                        <span className="block truncate text-sm font-medium">{eventTitle(ev)}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span>{ev.courseCode}</span>
                          <span>{fmtDate(ev.at)}</span>
                          <span className={`badge ${style.className}`}>{style.label}</span>
                          {role === 'student' && ev.isExtended && <span className="text-amber-700">Ek süre</span>}
                          {role === 'instructor' && ev.type === 'due' && ev.isPublished && (
                            <span>
                              {ev.submittedCount}/{ev.studentCount} teslim
                            </span>
                          )}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <CalendarFeedCard />
        </aside>
      </div>
    </div>
  );
}
