import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, FileText, Loader2, MessageSquare, TimerReset } from 'lucide-react';
import { services, getErrorMessage } from '../api/client';
import CountdownTimer from '../components/CountdownTimer';
import FileUploadProgress from '../components/FileUploadProgress';

const fmt = (d) => new Date(d).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });
const size = (b) => (b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(2)} MB`);

export default function AssignmentDetail() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await services.getAssignment(id);
      // Sunucu saati ile istemci saati arasındaki fark: geri sayım sunucu zamanına göre işler
      setOffset(new Date(res.serverTime).getTime() - Date.now());
      setData(res);
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  const effectiveMs = useMemo(() => {
    if (!data) return 0;
    const d = new Date(data.assignment.deadline).getTime();
    const e = data.extensionUntil ? new Date(data.extensionUntil).getTime() : 0;
    return Math.max(d, e);
  }, [data]);

  const handleUpload = async (file, onProgress) => {
    // Gönderimden hemen önce sunucu zamanına göre son kontrol
    if (Date.now() + offset > effectiveMs) {
      setLocked(true);
      throw new Error('Teslim süresi doldu. Dosya yüklenemez.');
    }
    return services.submitAssignment(id, file, onProgress);
  };

  if (loading) {
    return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-indigo-600" /></div>;
  }
  if (error || !data) {
    return (
      <div className="space-y-4">
        <Link to="/courses" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline">
          <ArrowLeft className="h-4 w-4" /> Derslere dön
        </Link>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error || 'Ödev yüklenemedi.'}</p>
      </div>
    );
  }

  const { assignment, course, extensionUntil, submissions } = data;
  const hasExtension = extensionUntil && new Date(extensionUntil).getTime() > new Date(assignment.deadline).getTime();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Link to="/courses" className="inline-flex items-center gap-1 text-sm text-indigo-600 hover:underline">
        <ArrowLeft className="h-4 w-4" /> Derslere dön
      </Link>

      <div className="card">
        <p className="text-xs font-medium uppercase tracking-wide text-indigo-600">{course.name}</p>
        <h1 className="mt-1 text-2xl font-bold">{assignment.title}</h1>
        <p className="mt-3 whitespace-pre-line text-slate-600">{assignment.description || 'Açıklama girilmemiş.'}</p>
        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          <span className="badge bg-slate-100 text-slate-700">Son teslim: {fmt(assignment.deadline)}</span>
          <span className="badge bg-slate-100 text-slate-700">Formatlar: {assignment.allowedExtensions.join(', ')}</span>
          <span className="badge bg-slate-100 text-slate-700">Maks. {assignment.maxSizeMB} MB</span>
        </div>
      </div>

      <CountdownTimer
        deadline={assignment.deadline}
        extensionUntil={extensionUntil}
        serverOffset={offset}
        onStatusChange={setLocked}
      />

      {hasExtension && (
        <div className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-700">
          <TimerReset className="h-4 w-4" />
          Size özel ek süre tanımlandı: {fmt(extensionUntil)} tarihine kadar teslim edebilirsiniz.
        </div>
      )}

      <div className="card">
        <h2 className="mb-4 text-lg font-semibold">Ödev Teslimi</h2>
        <FileUploadProgress
          allowedExtensions={assignment.allowedExtensions}
          maxSizeMB={assignment.maxSizeMB}
          disabled={locked}
          disabledMessage="Teslim Süresi Doldu — dosya yüklenemez"
          onUpload={handleUpload}
          onSuccess={load}
        />
      </div>

      <div className="card">
        <h2 className="mb-4 text-lg font-semibold">Teslim Geçmişi</h2>
        {submissions.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-500">Henüz teslim yapmadınız.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {submissions.map((s, i) => (
              <li key={s.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <FileText className="h-5 w-5 shrink-0 text-slate-400" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {s.fileName} {i === 0 && <span className="badge ml-1 bg-indigo-100 text-indigo-700">Güncel</span>}
                      </p>
                      <p className="text-xs text-slate-500">{fmt(s.submittedAt)} • {size(s.fileSize)}</p>
                    </div>
                  </div>
                  {s.grade != null ? (
                    <span className="badge bg-emerald-100 text-sm text-emerald-700">Not: {s.grade}/100</span>
                  ) : (
                    <span className="badge bg-amber-100 text-amber-700">Değerlendirme bekliyor</span>
                  )}
                </div>
                {s.feedback && (
                  <p className="mt-2 flex gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
                    <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    {s.feedback}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}