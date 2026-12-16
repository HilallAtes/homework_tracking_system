import { useEffect, useMemo, useState } from 'react';
import { Award, BarChart3, Loader2, TrendingDown } from 'lucide-react';
import { Bar, Line } from 'react-chartjs-2';
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
} from 'chart.js';
import { services, getErrorMessage } from '../api/client';

ChartJS.register(CategoryScale, LinearScale, BarElement, PointElement, LineElement, Filler, Tooltip, Legend, Title);

const COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#8b5cf6'];
const gradeTone = (g) =>
  g >= 85 ? 'bg-emerald-100 text-emerald-700' : g >= 60 ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700';

export default function StudentReport() {
  const [grades, setGrades] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    services
      .getStudentReport()
      .then((res) => setGrades(res.grades))
      .catch((e) => setError(getErrorMessage(e)))
      .finally(() => setLoading(false));
  }, []);

  // Tüm değerler notlardan dinamik hesaplanır
  const summary = useMemo(() => {
    if (!grades.length) return null;
    const avg = grades.reduce((s, g) => s + g.grade, 0) / grades.length;
    const byCourse = {};
    grades.forEach((g) => {
      byCourse[g.courseName] ??= { sum: 0, count: 0 };
      byCourse[g.courseName].sum += g.grade;
      byCourse[g.courseName].count += 1;
    });
    const courseStats = Object.entries(byCourse).map(([name, v]) => ({
      name,
      avg: Math.round((v.sum / v.count) * 10) / 10,
      count: v.count,
    }));
    const sorted = [...grades].sort((a, b) => b.grade - a.grade);
    return { avg, courseStats, best: sorted[0], worst: sorted[sorted.length - 1] };
  }, [grades]);

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-indigo-600" /></div>;
  if (error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;

  if (!summary) {
    return (
      <div className="card py-16 text-center text-slate-500">
        <BarChart3 className="mx-auto mb-3 h-10 w-10 text-slate-300" />
        Henüz notlandırılmış ödeviniz bulunmuyor.
      </div>
    );
  }

  const barData = {
    labels: summary.courseStats.map((c) => c.name),
    datasets: [
      {
        label: 'Ders ortalaması',
        data: summary.courseStats.map((c) => c.avg),
        backgroundColor: summary.courseStats.map((_, i) => COLORS[i % COLORS.length]),
        borderRadius: 6,
      },
    ],
  };
  const barOptions = {
    responsive: true,
    plugins: { legend: { display: false }, title: { display: true, text: 'Ders Bazlı Not Ortalaması' } },
    scales: { y: { min: 0, max: 100 } },
  };

  const lineData = {
    labels: grades.map((g) => g.assignmentTitle),
    datasets: [
      {
        label: 'Not',
        data: grades.map((g) => g.grade),
        borderColor: '#6366f1',
        backgroundColor: 'rgba(99,102,241,0.15)',
        fill: true,
        tension: 0.3,
        pointRadius: 5,
      },
      {
        label: 'Genel ortalama',
        data: grades.map(() => Math.round(summary.avg * 10) / 10),
        borderColor: '#f59e0b',
        borderDash: [6, 6],
        pointRadius: 0,
      },
    ],
  };
  const lineOptions = {
    responsive: true,
    plugins: { title: { display: true, text: 'Not Gelişimi (zaman sırasına göre)' } },
    scales: { y: { min: 0, max: 100 } },
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Karnem</h1>
        <p className="text-sm text-slate-500">Aldığınız notlar ve genel başarı durumunuz.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card !bg-indigo-600 !text-white">
          <p className="text-xs uppercase tracking-wide opacity-80">Genel Ortalama</p>
          <p className="mt-1 text-4xl font-bold">{summary.avg.toFixed(1)}</p>
          <p className="mt-1 text-xs opacity-80">{grades.length} notlandırılmış ödev</p>
        </div>
        <div className="card flex items-center gap-3">
          <Award className="h-8 w-8 text-emerald-500" />
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-wide text-slate-500">En yüksek not</p>
            <p className="text-xl font-bold">{summary.best.grade}</p>
            <p className="truncate text-xs text-slate-500">{summary.best.assignmentTitle}</p>
          </div>
        </div>
        <div className="card flex items-center gap-3">
          <TrendingDown className="h-8 w-8 text-amber-500" />
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-wide text-slate-500">En düşük not</p>
            <p className="text-xl font-bold">{summary.worst.grade}</p>
            <p className="truncate text-xs text-slate-500">{summary.worst.assignmentTitle}</p>
          </div>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="card min-w-0"><Bar data={barData} options={barOptions} /></div>
        <div className="card min-w-0"><Line data={lineData} options={lineOptions} /></div>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="mb-3 text-lg font-semibold">Tüm Notlar</h2>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="py-2 pr-4">Ders</th>
              <th className="py-2 pr-4">Ödev</th>
              <th className="py-2 pr-4">Not</th>
              <th className="py-2 pr-4">Tarih</th>
              <th className="py-2">Geri Bildirim</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {[...grades].reverse().map((g) => (
              <tr key={g.id}>
                <td className="py-2 pr-4">{g.courseName}</td>
                <td className="py-2 pr-4 font-medium">{g.assignmentTitle}</td>
                <td className="py-2 pr-4"><span className={`badge ${gradeTone(g.grade)}`}>{g.grade}</span></td>
                <td className="py-2 pr-4 text-slate-500">{new Date(g.gradedAt).toLocaleDateString('tr-TR')}</td>
                <td className="py-2 text-slate-600">{g.feedback || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}