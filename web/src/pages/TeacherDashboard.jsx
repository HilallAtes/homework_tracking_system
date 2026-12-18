import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BarChart3, Download, Users } from 'lucide-react';
import { Bar } from 'react-chartjs-2';
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, Title, Tooltip } from 'chart.js';
import { services, getErrorMessage, toast } from '../api/client';
import CourseSelect from '../components/CourseSelect';
import Spinner from '../components/Spinner';
import { fmtDate } from '../lib/format';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Title);

const fmtAvg = (v) => (v == null ? '—' : v.toFixed(2));

/* Eğitmen panosu: seçilen dersin istatistikleri (GET /api/courses/:id/stats) */
export default function TeacherDashboard() {
  const [courses, setCourses] = useState([]);
  const [courseId, setCourseId] = useState(null);
  const [stats, setStats] = useState(null);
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
      .getCourseStats(courseId)
      .then((s) => {
        setStats(s);
        setError('');
      })
      .catch((e) => setError(getErrorMessage(e)))
      .finally(() => setLoading(false));
  }, [courseId]);

  const course = courses.find((c) => c.id === courseId);

  return (
    <div className="space-y-6" data-testid="dashboard">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Genel Bakış</h1>
          <p className="text-sm text-slate-500">Ders bazında teslim oranları, not dağılımı ve teslim etmeyenler.</p>
        </div>
        {courses.length > 0 && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <CourseSelect courses={courses} value={courseId} onChange={setCourseId} />
            <button
              className="btn btn-secondary"
              onClick={() =>
                services.downloadGradebook(course.id, course.code).catch((e) => toast('error', getErrorMessage(e)))
              }
              data-testid="gradebook-download"
            >
              <Download className="h-4 w-4" /> CSV
            </button>
          </div>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!loading && courses.length === 0 && (
        <div className="card py-12 text-center text-slate-500">
          Henüz dersiniz yok.{' '}
          <Link to="/courses" className="text-indigo-600 hover:underline">
            Derslerim
          </Link>{' '}
          sayfasından ders oluşturun.
        </div>
      )}
      {loading && <Spinner />}

      {!loading && stats && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="card flex items-center gap-3">
              <Users className="h-8 w-8 text-indigo-500" />
              <div>
                <p className="text-2xl font-bold" data-testid="stat-students">
                  {stats.studentCount}
                </p>
                <p className="text-xs text-slate-500">Öğrenci</p>
              </div>
            </div>
            <div className="card flex items-center gap-3">
              <BarChart3 className="h-8 w-8 text-emerald-500" />
              <div>
                <p className="text-2xl font-bold" data-testid="stat-average">
                  {fmtAvg(stats.classAverage)}
                </p>
                <p className="text-xs text-slate-500">Sınıf ortalaması (0–100)</p>
              </div>
            </div>
            <div className="card flex items-center gap-3">
              <AlertTriangle className="h-8 w-8 text-amber-500" />
              <div>
                <p className="text-2xl font-bold">
                  {stats.missingSubmissions.reduce((n, m) => n + m.students.length, 0)}
                </p>
                <p className="text-xs text-slate-500">Süresi geçmiş eksik teslim</p>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card min-w-0">
              <h2 className="mb-2 font-semibold">Ödev bazında teslim oranı</h2>
              {stats.assignments.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">Yayında ödev yok.</p>
              ) : (
                <Bar
                  data={{
                    labels: stats.assignments.map((a) => a.title),
                    datasets: [
                      {
                        label: 'Teslim oranı (%)',
                        data: stats.assignments.map((a) => Math.round(a.submissionRate * 100)),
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
              )}
            </div>
            <div className="card min-w-0">
              <h2 className="mb-2 font-semibold">Ortalama dağılımı (öğrenci sayısı)</h2>
              <Bar
                data={{
                  labels: stats.gradeDistribution.map((g) => `${g.min}–${g.max}`),
                  datasets: [
                    {
                      label: 'Öğrenci',
                      data: stats.gradeDistribution.map((g) => g.count),
                      backgroundColor: '#10b981',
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
            </div>
          </div>

          {stats.assignments.some((a) => a.averagePercent != null) && (
            <div className="card min-w-0" data-testid="assignment-averages">
              <h2 className="mb-2 font-semibold">Ödev bazında not ortalaması (%)</h2>
              <Bar
                data={{
                  labels: stats.assignments.map((a) => a.title),
                  datasets: [
                    {
                      label: 'Ortalama (%)',
                      data: stats.assignments.map((a) => a.averagePercent),
                      backgroundColor: '#f59e0b',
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
            <h2 className="mb-3 font-semibold">Ödevler</h2>
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Ödev</th>
                  <th className="py-2 pr-4">Son teslim</th>
                  <th className="py-2 pr-4">Teslim</th>
                  <th className="py-2 pr-4">Geç</th>
                  <th className="py-2 pr-4">Eksik</th>
                  <th className="py-2">Ort. (%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stats.assignments.map((a) => (
                  <tr key={a.assignmentId}>
                    <td className="py-2 pr-4">
                      <Link to={`/grading/${a.assignmentId}`} className="text-indigo-600 hover:underline">
                        {a.title}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 text-slate-600">{fmtDate(a.dueAt)}</td>
                    <td className="py-2 pr-4">{a.submittedCount}</td>
                    <td className="py-2 pr-4">{a.lateCount}</td>
                    <td className="py-2 pr-4">{a.missingCount}</td>
                    <td className="py-2">{a.averagePercent ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {stats.missingSubmissions.length > 0 && (
            <div className="card">
              <h2 className="mb-3 font-semibold">Teslim etmeyenler (süresi geçmiş ödevler)</h2>
              <div className="space-y-3">
                {stats.missingSubmissions.map((m) => (
                  <div key={m.assignmentId}>
                    <p className="text-sm font-medium">{m.title}</p>
                    <p className="text-sm text-slate-600">{m.students.map((s) => s.fullName).join(', ')}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
