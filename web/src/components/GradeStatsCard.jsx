import { useEffect, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, Tooltip } from 'chart.js';
import { services, getErrorMessage } from '../api/client';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip);

const fmt = (v) => (v == null ? '—' : String(v));

/* Ödevin not dağılımı (GET /api/assignments/:id/grade-stats).
 * refreshKey değişince (ör. not kaydedilince) yeniden yüklenir. */
export default function GradeStatsCard({ assignmentId, refreshKey = 0 }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    services
      .getAssignmentGradeStats(assignmentId)
      .then((s) => {
        if (!active) return;
        setStats(s);
        setError('');
      })
      .catch((e) => active && setError(getErrorMessage(e)));
    return () => {
      active = false;
    };
  }, [assignmentId, refreshKey]);

  if (error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  if (!stats) return null;

  const { points } = stats;
  const items = [
    ['Notlanan', `${stats.gradedCount} / ${stats.submittedCount}`],
    ['Ortalama', fmt(points.mean)],
    ['Medyan', fmt(points.median)],
    ['En düşük', fmt(points.min)],
    ['En yüksek', fmt(points.max)],
    ['Std. sapma', fmt(points.stdDev)],
  ];

  return (
    <div className="card min-w-0 space-y-3" data-testid="grade-stats">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Not dağılımı</h2>
        <p className="text-xs text-slate-500">Son teslimlerin ceza sonrası puanı, {stats.maxPoints} üzerinden</p>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
        {items.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-slate-50 px-2 py-1.5">
            <dt className="text-[11px] uppercase text-slate-500">{label}</dt>
            <dd className="font-semibold" data-testid={`grade-stat-${label}`}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {stats.gradedCount === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500" data-testid="grade-stats-empty">
          Henüz not girilmedi.
        </p>
      ) : (
        <Bar
          data={{
            labels: stats.distribution.map((b) => `%${b.min}–${b.max}`),
            datasets: [
              {
                label: 'Öğrenci',
                data: stats.distribution.map((b) => b.count),
                backgroundColor: '#6366f1',
                borderRadius: 6,
              },
            ],
          }}
          options={{
            responsive: true,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
          }}
        />
      )}
    </div>
  );
}
