import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, ClipboardCheck, Loader2, Users, FileText } from 'lucide-react';
import { Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  BarElement,
  CategoryScale,
  Legend,
  LinearScale,
  Title,
  Tooltip,
} from 'chart.js';
import { services, getErrorMessage } from '../api/client';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend, Title);

const COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#8b5cf6'];

export default function TeacherDashboard() {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    services
      .getTeacherReport()
      .then(setReport)
      .catch((e) => setError(getErrorMessage(e)))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-indigo-600" /></div>;
  if (error || !report) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error || 'Rapor yüklenemedi.'}</p>;

  const { totals, courses, assignments } = report;

  const averageData = {
    labels: courses.map((c) => c.name),
    datasets: [
      {
        label: 'Sınıf ortalaması',
        data: courses.map((c) => c.average),
        backgroundColor: courses.map((_, i) => COLORS[i % COLORS.length]),
        borderRadius: 6,
      },
    ],
  };
  const averageOptions = {
    responsive: true,
    plugins: { legend: { display: false }, title: { display: true, text: 'Ders Bazlı Sınıf Ortalamaları' } },
    scales: { y: { min: 0, max: 100, title: { display: true, text: 'Ortalama not' } } },
  };

  const rateData = {
    labels: assignments.map((a) => a.title),
    datasets: [
      {
        label: 'Teslim oranı (%)',
        data: assignments.map((a) => a.rate),
        backgroundColor: assignments.map((a) => (a.rate >= 75 ? '#10b981' : a.rate >= 40 ? '#f59e0b' : '#ef4444')),
        borderRadius: 6,
      },
    ],
  };
  const rateOptions = {
    indexAxis: 'y',
    responsive: true,
    plugins: {
      legend: { display: false },
      title: { display: true, text: 'Ödev Teslim Oranları' },
      tooltip: {
        callbacks: {
          label: (ctx) => {
            const a = assignments[ctx.dataIndex];
            return `%${a.rate} (${a.submitted}/${a.total} öğrenci)`;
          },
        },
      },
    },
    scales: { x: { min: 0, max: 100, title: { display: true, text: 'Teslim oranı (%)' } } },
  };

  const cards = [
    { label: 'Ders', value: totals.courses, icon: BookOpen, tone: 'bg-indigo-100 text-indigo-600' },
    { label: 'Ödev', value: totals.assignments, icon: FileText, tone: 'bg-emerald-100 text-emerald-600' },
    { label: 'Öğrenci', value: totals.students, icon: Users, tone: 'bg-cyan-100 text-cyan-600' },
    { label: 'Bekleyen Not', value: totals.pendingGrading, icon: ClipboardCheck, tone: 'bg-amber-100 text-amber-600' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Genel Bakış</h1>
        <p className="text-sm text-slate-500">Derslerinizin ve ödevlerinizin özeti.</p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {cards.map(({ label, value, icon: Icon, tone }) => (
          <div key={label} className="card flex items-center gap-4 !p-4">
            <div className={`flex h-11 w-11 items-center justify-center rounded-xl ${tone}`}>
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <p className="text-2xl font-bold leading-none">{value}</p>
              <p className="mt-1 text-xs text-slate-500">{label}</p>
            </div>
          </div>
        ))}
      </div>

      {totals.pendingGrading > 0 && (
        <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span>{totals.pendingGrading} teslim notlandırılmayı bekliyor.</span>
          <Link to="/grading" className="font-medium underline">Notlandırmaya git</Link>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="card min-w-0">
          {courses.length ? <Bar data={averageData} options={averageOptions} /> : <p className="py-10 text-center text-sm text-slate-500">Ders verisi yok.</p>}
        </div>
        <div className="card min-w-0">
          {assignments.length ? <Bar data={rateData} options={rateOptions} /> : <p className="py-10 text-center text-sm text-slate-500">Ödev verisi yok.</p>}
        </div>
      </div>

      <div className="card overflow-x-auto">
        <h2 className="mb-3 text-lg font-semibold">Ders Özeti</h2>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="py-2 pr-4">Ders</th>
              <th className="py-2 pr-4">Öğrenci</th>
              <th className="py-2 pr-4">Notlanan Teslim</th>
              <th className="py-2">Ortalama</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {courses.map((c) => (
              <tr key={c.id}>
                <td className="py-2 pr-4 font-medium">{c.name}</td>
                <td className="py-2 pr-4">{c.studentCount}</td>
                <td className="py-2 pr-4">{c.gradedCount}</td>
                <td className="py-2">{c.gradedCount ? c.average.toFixed(1) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}