import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download, Loader2, Save, TimerReset } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import ExtensionModal from '../components/ExtensionModal';

const fmt = (d) => new Date(d).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });

/* ------------------------------------------------------------------ */
/* Ödev listesi (/grading)                                            */
/* ------------------------------------------------------------------ */
function AssignmentList() {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    services
      .getTeacherAssignments()
      .then(setList)
      .catch((e) => setError(getErrorMessage(e)))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-indigo-600" /></div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Notlandırma</h1>
        <p className="text-sm text-slate-500">Notlandırmak istediğiniz ödevi seçin.</p>
      </div>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="py-2 pr-4">Ödev</th>
              <th className="py-2 pr-4">Ders</th>
              <th className="py-2 pr-4">Son Teslim</th>
              <th className="py-2 pr-4">Teslim</th>
              <th className="py-2 pr-4">Bekleyen Not</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.map((a) => (
              <tr key={a.id}>
                <td className="py-3 pr-4 font-medium">{a.title}</td>
                <td className="py-3 pr-4 text-slate-600">{a.courseName}</td>
                <td className="py-3 pr-4 text-slate-600">{fmt(a.deadline)}</td>
                <td className="py-3 pr-4">{a.submittedCount}/{a.totalStudents}</td>
                <td className="py-3 pr-4">
                  {a.pendingGrading > 0 ? (
                    <span className="badge bg-amber-100 text-amber-700">{a.pendingGrading}</span>
                  ) : (
                    <span className="badge bg-emerald-100 text-emerald-700">0</span>
                  )}
                </td>
                <td className="py-3 text-right">
                  <Link to={`/grading/${a.id}`} className="btn btn-primary !py-1">Notlandır</Link>
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr><td colSpan={6} className="py-8 text-center text-slate-500">Henüz ödev bulunmuyor.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Notlandırma tablosu (/grading/:assignmentId)                       */
/* ------------------------------------------------------------------ */
function GradingTable({ assignmentId }) {
  const [data, setData] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState(null);
  const [extRow, setExtRow] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await services.getAssignmentSubmissions(assignmentId);
      setData(res);
      setDrafts(
        Object.fromEntries(
          res.rows.map((r) => [r.studentId, { grade: r.submission?.grade ?? '', feedback: r.submission?.feedback ?? '' }])
        )
      );
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [assignmentId]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  const stats = useMemo(() => {
    if (!data) return null;
    const graded = data.rows.filter((r) => r.submission?.grade != null);
    const avg = graded.length ? graded.reduce((s, r) => s + r.submission.grade, 0) / graded.length : null;
    return {
      total: data.rows.length,
      submitted: data.rows.filter((r) => r.submission).length,
      graded: graded.length,
      avg,
    };
  }, [data]);

  const setDraft = (studentId, patch) =>
    setDrafts((d) => ({ ...d, [studentId]: { ...d[studentId], ...patch } }));

  const saveRow = async (row) => {
    const d = drafts[row.studentId];
    const g = Number(d.grade);
    if (d.grade === '' || Number.isNaN(g) || g < 0 || g > 100) {
      toast('error', 'Not 0 ile 100 arasında bir sayı olmalıdır.');
      return;
    }
    setSavingId(row.studentId);
    try {
      const updated = await services.gradeSubmission(row.submission.id, { grade: g, feedback: d.feedback });
      setData((cur) => ({
        ...cur,
        rows: cur.rows.map((r) =>
          r.studentId === row.studentId ? { ...r, submission: { ...r.submission, ...updated } } : r
        ),
      }));
      toast('success', `${row.studentName} için not kaydedildi.`);
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setSavingId(null);
    }
  };

  const saveExtension = async (until) => {
    await services.setExtension(assignmentId, extRow.studentId, until);
    setData((cur) => ({
      ...cur,
      rows: cur.rows.map((r) => (r.studentId === extRow.studentId ? { ...r, extensionUntil: until } : r)),
    }));
    toast('success', until ? `${extRow.studentName} için ek süre tanımlandı.` : 'Ek süre kaldırıldı.');
    setExtRow(null);
  };

  const exportCsv = () => {
    // Excel formül enjeksiyonuna karşı: =, +, -, @ ile başlayan hücrelerin başına ' konur
    const safe = (v) => {
      const s = String(v ?? '');
      return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    };
    const esc = (v) => `"${safe(v).replace(/"/g, '""')}"`;
    const header = ['Öğrenci', 'E-posta', 'Dosya', 'Teslim Tarihi', 'Not', 'Geri Bildirim', 'Ek Süre'];
    const lines = data.rows.map((r) => [
      r.studentName,
      r.studentEmail,
      r.submission?.fileName ?? '',
      r.submission ? new Date(r.submission.submittedAt).toLocaleString('tr-TR') : 'Teslim yok',
      r.submission?.grade ?? '',
      r.submission?.feedback ?? '',
      r.extensionUntil ? new Date(r.extensionUntil).toLocaleString('tr-TR') : '',
    ]);
    // ';' ayracı + BOM: Türkçe Excel'de doğru açılır
    const csv = '\uFEFF' + [header, ...lines].map((row) => row.map(esc).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${data.assignment.title.replace(/[\\/:*?"<>|\s]+/g, '_')}_notlar.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-indigo-600" /></div>;
  if (error || !data) {
    return (
      <div className="space-y-4">
        <Link to="/grading" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline">
          <ArrowLeft className="h-4 w-4" /> Ödevlere dön
        </Link>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error || 'Veri yüklenemedi.'}</p>
      </div>
    );
  }

  const { assignment, course, rows } = data;

  return (
    <div className="space-y-6">
      <Link to="/grading" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline">
        <ArrowLeft className="h-4 w-4" /> Ödevlere dön
      </Link>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-indigo-600">{course.name}</p>
          <h1 className="text-2xl font-bold">{assignment.title}</h1>
          <p className="text-sm text-slate-500">Son teslim: {new Date(assignment.deadline).toLocaleString('tr-TR')}</p>
        </div>
        <button className="btn btn-secondary" onClick={exportCsv}>
          <Download className="h-4 w-4" /> CSV İndir
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Öğrenci', stats.total],
          ['Teslim Eden', `${stats.submitted}/${stats.total}`],
          ['Notlanan', `${stats.graded}/${stats.submitted}`],
          ['Ortalama', stats.avg != null ? stats.avg.toFixed(1) : '-'],
        ].map(([label, value]) => (
          <div key={label} className="card !p-4">
            <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
            <p className="text-2xl font-bold">{value}</p>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="py-2 pr-4">Öğrenci</th>
              <th className="py-2 pr-4">Teslim</th>
              <th className="w-24 py-2 pr-4">Not</th>
              <th className="py-2 pr-4">Geri Bildirim</th>
              <th className="py-2 text-right">İşlem</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top">
            {rows.map((r) => {
              const d = drafts[r.studentId] || { grade: '', feedback: '' };
              const sub = r.submission;
              const dirty =
                sub && (String(d.grade) !== String(sub.grade ?? '') || d.feedback !== (sub.feedback ?? ''));
              return (
                <tr key={r.studentId}>
                  <td className="py-3 pr-4">
                    <p className="font-medium">{r.studentName}</p>
                    <p className="text-xs text-slate-500">{r.studentEmail}</p>
                    {r.extensionUntil && (
                      <span className="badge mt-1 gap-1 bg-indigo-100 text-indigo-700">
                        <TimerReset className="h-3 w-3" /> Ek süre: {fmt(r.extensionUntil)}
                      </span>
                    )}
                  </td>
                  <td className="py-3 pr-4">
                    {sub ? (
                      <>
                        <p className="max-w-[180px] truncate">{sub.fileName}</p>
                        <p className="text-xs text-slate-500">{fmt(sub.submittedAt)}</p>
                        {r.submissionCount > 1 && <p className="text-xs text-slate-400">{r.submissionCount} teslim</p>}
                      </>
                    ) : (
                      <span className="badge bg-red-100 text-red-700">Teslim yok</span>
                    )}
                  </td>
                  <td className="py-3 pr-4">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      className="input !py-1"
                      disabled={!sub}
                      value={d.grade}
                      onChange={(e) => setDraft(r.studentId, { grade: e.target.value })}
                      onKeyDown={(e) => e.key === 'Enter' && sub && saveRow(r)}
                      aria-label={`${r.studentName} notu`}
                    />
                  </td>
                  <td className="py-3 pr-4">
                    <textarea
                      rows={1}
                      className="input !py-1"
                      disabled={!sub}
                      placeholder={sub ? 'Geri bildirim yazın...' : '-'}
                      value={d.feedback}
                      onChange={(e) => setDraft(r.studentId, { feedback: e.target.value })}
                      aria-label={`${r.studentName} geri bildirimi`}
                    />
                  </td>
                  <td className="py-3 text-right">
                    <div className="flex justify-end gap-2">
                      <button
                        className="btn btn-primary !px-3 !py-1"
                        disabled={!sub || savingId === r.studentId || (sub.grade != null && !dirty)}
                        onClick={() => saveRow(r)}
                      >
                        {savingId === r.studentId ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                        Kaydet
                      </button>
                      <button className="btn btn-secondary !px-3 !py-1" onClick={() => setExtRow(r)} title="Ek süre tanı">
                        <TimerReset className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ExtensionModal
        open={Boolean(extRow)}
        onClose={() => setExtRow(null)}
        onSave={saveExtension}
        studentName={extRow?.studentName}
        assignmentTitle={assignment.title}
        deadline={assignment.deadline}
        currentExtension={extRow?.extensionUntil}
      />
    </div>
  );
}

export default function TeacherGrading() {
  const { assignmentId } = useParams();
  return assignmentId ? <GradingTable key={assignmentId} assignmentId={assignmentId} /> : <AssignmentList />;
}