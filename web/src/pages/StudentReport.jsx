import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar } from 'react-chartjs-2';
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, Tooltip } from 'chart.js';
import { services, getErrorMessage } from '../api/client';
import CourseSelect from '../components/CourseSelect';
import Spinner from '../components/Spinner';
import StatusBadge from '../components/StatusBadge';
import { fmtDate } from '../lib/format';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip);

const fmtAvg = (v) => (v == null ? '—' : v.toFixed(2));

/* Öğrenci karnesi: seçilen derste ağırlıklı ortalama (GET /api/courses/:id/my-average) */
export default function StudentReport() {
  const [courses, setCourses] = useState([]);
  const [courseId, setCourseId] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    services
      .getCourses()
      .then(({ items }) => {
        setCourses(items);
        setCourseId(items[0]?.id ?? null);
        if (!items.length) setLoading(false);
      })
      .catch((e) => {
        setError(getErrorMessage(e));
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!courseId) return;
    setLoading(true);
    services
      .getMyAverage(courseId)
      .then((r) => {
        setReport(r);
        setError('');
      })
      .catch((e) => setError(getErrorMessage(e)))
      .finally(() => setLoading(false));
  }, [courseId]);

  const graded = report?.items.filter((i) => i.grade) ?? [];

  return (
    <div className="space-y-6" data-testid="student-report">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Karnem</h1>
          <p className="text-sm text-slate-500">
            Ortalamalar 0–100 ölçeğindedir ve ödev ağırlıklarına göre hesaplanır.
          </p>
        </div>
        {courses.length > 0 && <CourseSelect courses={courses} value={courseId} onChange={setCourseId} />}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!loading && courses.length === 0 && (
        <div className="card py-12 text-center text-slate-500">
          Henüz bir derse kayıtlı değilsiniz.{' '}
          <Link to="/courses" className="text-indigo-600 hover:underline">
            Derslerim
          </Link>{' '}
          sayfasından katılın.
        </div>
      )}
      {loading && <Spinner />}

      {!loading && report && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="card">
              <p className="text-xs uppercase text-slate-500">Ortalamam</p>
              <p className="text-3xl font-bold text-indigo-700" data-testid="my-average">
                {fmtAvg(report.average)}
              </p>
            </div>
            <div className="card">
              <p className="text-xs uppercase text-slate-500">Sınıf ortalaması</p>
              <p className="text-3xl font-bold text-slate-700">{fmtAvg(report.classAverage)}</p>
            </div>
          </div>

          {graded.length > 0 && (
            <div className="card min-w-0">
              <h2 className="mb-2 font-semibold">Notlarım (100 üzerinden)</h2>
              <Bar
                data={{
                  labels: graded.map((i) => i.title),
                  datasets: [
                    {
                      label: 'Not',
                      data: graded.map((i) => Math.round((i.grade.finalPoints / i.maxPoints) * 10000) / 100),
                      backgroundColor: '#6366f1',
                      borderRadius: 6,
                    },
                  ],
                }}
                options={{
                  responsive: true,
                  plugins: { legend: { display: false } },
                  scales: { y: { min: 0, max: 100 } },
                }}
              />
            </div>
          )}

          <div className="card overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Ödev</th>
                  <th className="py-2 pr-4">Son teslim</th>
                  <th className="py-2 pr-4">Ağırlık</th>
                  <th className="py-2 pr-4">Durum</th>
                  <th className="py-2">Not</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.items.map((i) => (
                  <tr key={i.assignmentId} data-testid="report-row">
                    <td className="py-2 pr-4">
                      <Link to={`/assignments/${i.assignmentId}`} className="text-indigo-600 hover:underline">
                        {i.title}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 text-slate-600">{fmtDate(i.dueAt)}</td>
                    <td className="py-2 pr-4">{i.weight}</td>
                    <td className="py-2 pr-4">
                      <StatusBadge status={i.status} />
                    </td>
                    <td className="py-2">
                      {i.grade ? (
                        <span>
                          {i.grade.finalPoints}/{i.maxPoints}
                          {i.grade.latePenaltyApplied > 0 && (
                            <span className="text-xs text-amber-600"> (−{i.grade.latePenaltyApplied})</span>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-400" data-testid="report-no-grade">
                          {i.excused && 'Ortalamaya girmez'}
                          {!i.excused && i.status !== 'missing' && 'Not henüz geri verilmedi'}
                          {!i.excused && i.status !== 'missing' && i.countsInAverage && ' (şimdilik 0 sayılır)'}
                          {!i.excused && i.status === 'missing' && (i.countsInAverage ? '0 sayılır' : '—')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {report.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      Bu derste yayında ödev yok.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
