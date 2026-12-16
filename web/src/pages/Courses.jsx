import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, CalendarClock, KeyRound, Loader2, Plus, Trash2, Users } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { useAuth } from '../context/AuthContext';

const EXTENSIONS = ['.pdf', '.zip', '.docx', '.pptx', '.txt', '.rar'];
const fmt = (d) => new Date(d).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });
const toLocalInput = (ms) => {
  const d = new Date(ms);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const newAssignmentForm = () => ({
  title: '',
  description: '',
  deadline: toLocalInput(Date.now() + 7 * 24 * 3600e3),
  allowedExtensions: ['.pdf', '.zip'],
  maxSizeMB: 10,
});

export default function Courses() {
  const { role } = useAuth();
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(null);

  const [assignments, setAssignments] = useState([]);
  const [aLoading, setALoading] = useState(false);

  const [showCourseForm, setShowCourseForm] = useState(false);
  const [courseForm, setCourseForm] = useState({ name: '', description: '' });
  const [joinCode, setJoinCode] = useState('');
  const [showAssignForm, setShowAssignForm] = useState(false);
  const [assignForm, setAssignForm] = useState(newAssignmentForm);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const canDeleteCourse = role === 'teacher' || role === 'admin';

  const loadCourses = useCallback(async () => {
    try {
      const list = await services.getCourses();
      setCourses(list);
      setSelectedId((cur) => (cur && list.some((c) => c.id === cur) ? cur : list[0]?.id ?? null));
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCourses();
  }, [loadCourses]);

  const loadAssignments = useCallback(async (courseId) => {
    if (!courseId) return setAssignments([]);
    setALoading(true);
    try {
      setAssignments(await services.getCourseAssignments(courseId));
    } catch (e) {
      toast('error', getErrorMessage(e));
    } finally {
      setALoading(false);
    }
  }, []);

  useEffect(() => {
    loadAssignments(selectedId);
  }, [selectedId, loadAssignments]);

  const selected = courses.find((c) => c.id === selectedId);

  const createCourse = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const course = await services.createCourse({ name: courseForm.name.trim(), description: courseForm.description.trim() });
      toast('success', `Ders oluşturuldu. Katılım kodu: ${course.code}`);
      setCourseForm({ name: '', description: '' });
      setShowCourseForm(false);
      await loadCourses();
      setSelectedId(course.id);
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const deleteCourse = async () => {
    if (!selected) return;
    const ok = window.confirm(
      `"${selected.name}" dersini silmek istediğinize emin misiniz?\n\n` +
        'Bu derse ait tüm ödevler, öğrenci teslimleri ve notlar da kalıcı olarak silinir. Bu işlem geri alınamaz.'
    );
    if (!ok) return;
    setDeleting(true);
    try {
      await services.deleteCourse(selected.id);
      toast('success', `"${selected.name}" dersi silindi.`);
      setShowAssignForm(false);
      await loadCourses(); // seçili ders yoksa otomatik ilk derse (veya boşa) geçer
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const join = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const course = await services.joinCourse(joinCode.trim());
      toast('success', `"${course.name}" dersine katıldınız.`);
      setJoinCode('');
      await loadCourses();
      setSelectedId(course.id);
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const createAssignment = async (e) => {
    e.preventDefault();
    if (assignForm.allowedExtensions.length === 0) return toast('error', 'En az bir dosya türü seçin.');
    setBusy(true);
    try {
      await services.createAssignment(selectedId, {
        ...assignForm,
        title: assignForm.title.trim(),
        deadline: new Date(assignForm.deadline).toISOString(),
        maxSizeMB: Number(assignForm.maxSizeMB),
      });
      toast('success', 'Ödev oluşturuldu.');
      setAssignForm(newAssignmentForm());
      setShowAssignForm(false);
      await Promise.all([loadAssignments(selectedId), loadCourses()]);
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleExt = (ext) =>
    setAssignForm((f) => ({
      ...f,
      allowedExtensions: f.allowedExtensions.includes(ext)
        ? f.allowedExtensions.filter((x) => x !== ext)
        : [...f.allowedExtensions, ext],
    }));

  if (loading) {
    return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-indigo-600" /></div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">{role === 'admin' ? 'Tüm Dersler' : 'Derslerim'}</h1>
          <p className="text-sm text-slate-500">
            {role === 'student' && 'Kayıtlı olduğunuz dersler ve ödevleri.'}
            {role === 'teacher' && 'Verdiğiniz dersler ve ödevleri.'}
            {role === 'admin' && 'Sistemdeki tüm dersler. Gerekirse silebilirsiniz.'}
          </p>
        </div>

        {role === 'student' && (
          <form onSubmit={join} className="flex gap-2">
            <div className="relative">
              <KeyRound className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                className="input !pl-9 uppercase"
                placeholder="Ders kodu (örn. WEB101)"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                required
              />
            </div>
            <button className="btn btn-primary" disabled={busy}>Derse Katıl</button>
          </form>
        )}

        {role === 'teacher' && (
          <button className="btn btn-primary" onClick={() => setShowCourseForm((s) => !s)}>
            <Plus className="h-4 w-4" /> Yeni Ders
          </button>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {role === 'teacher' && showCourseForm && (
        <form onSubmit={createCourse} className="card grid gap-4 md:grid-cols-2">
          <div>
            <label className="label" htmlFor="cname">Ders adı</label>
            <input id="cname" required className="input" value={courseForm.name} onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="cdesc">Açıklama</label>
            <input id="cdesc" className="input" value={courseForm.description} onChange={(e) => setCourseForm({ ...courseForm, description: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 md:col-span-2">
            <button type="button" className="btn btn-secondary" onClick={() => setShowCourseForm(false)}>Vazgeç</button>
            <button className="btn btn-primary" disabled={busy}>Dersi Oluştur</button>
          </div>
        </form>
      )}

      {courses.length === 0 ? (
        <div className="card py-12 text-center text-slate-500">
          <BookOpen className="mx-auto mb-3 h-10 w-10 text-slate-300" />
          {role === 'student' ? 'Henüz bir derse kayıtlı değilsiniz. Yukarıdan ders kodu ile katılın.' : 'Henüz ders bulunmuyor.'}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {courses.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedId(c.id)}
                className={`card text-left transition hover:shadow-md ${
                  c.id === selectedId ? '!border-indigo-500 ring-1 ring-indigo-500' : ''
                }`}
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <h3 className="font-semibold">{c.name}</h3>
                  <span className="badge bg-indigo-50 font-mono text-indigo-700">{c.code}</span>
                </div>
                <p className="mb-3 line-clamp-2 text-sm text-slate-500">{c.description || 'Açıklama yok.'}</p>
                <div className="flex items-center gap-4 text-xs text-slate-500">
                  <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {c.studentCount} öğrenci</span>
                  <span className="flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" /> {c.assignmentCount} ödev</span>
                </div>
                <p className="mt-2 text-xs text-slate-400">{c.teacherName}</p>
              </button>
            ))}
          </div>

          {selected && (
            <div className="card space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">{selected.name} — Ödevler</h2>
                  {role === 'teacher' && (
                    <p className="text-xs text-slate-500">
                      Öğrenci katılım kodu: <span className="font-mono font-semibold text-indigo-700">{selected.code}</span>
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  {role === 'teacher' && (
                    <button className="btn btn-secondary" onClick={() => setShowAssignForm((s) => !s)}>
                      <Plus className="h-4 w-4" /> Ödev Ekle
                    </button>
                  )}
                  {canDeleteCourse && (
                    <button
                      className="btn btn-secondary !border-red-200 text-red-600 hover:!bg-red-50"
                      onClick={deleteCourse}
                      disabled={deleting}
                      title="Dersi sil"
                    >
                      {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                      Dersi Sil
                    </button>
                  )}
                </div>
              </div>

              {role === 'teacher' && showAssignForm && (
                <form onSubmit={createAssignment} className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 md:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="atitle">Başlık</label>
                    <input id="atitle" required className="input" value={assignForm.title} onChange={(e) => setAssignForm({ ...assignForm, title: e.target.value })} />
                  </div>
                  <div>
                    <label className="label" htmlFor="adeadline">Son teslim</label>
                    <input id="adeadline" type="datetime-local" required className="input" value={assignForm.deadline} onChange={(e) => setAssignForm({ ...assignForm, deadline: e.target.value })} />
                  </div>
                  <div className="md:col-span-2">
                    <label className="label" htmlFor="adesc">Açıklama</label>
                    <textarea id="adesc" rows={2} className="input" value={assignForm.description} onChange={(e) => setAssignForm({ ...assignForm, description: e.target.value })} />
                  </div>
                  <div>
                    <span className="label">İzin verilen dosya türleri</span>
                    <div className="flex flex-wrap gap-2">
                      {EXTENSIONS.map((ext) => (
                        <label key={ext} className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium ${assignForm.allowedExtensions.includes(ext) ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-300 bg-white text-slate-600'}`}>
                          <input type="checkbox" className="hidden" checked={assignForm.allowedExtensions.includes(ext)} onChange={() => toggleExt(ext)} />
                          {ext}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="label" htmlFor="amax">Maksimum dosya boyutu (MB)</label>
                    <input id="amax" type="number" min="1" max="100" required className="input" value={assignForm.maxSizeMB} onChange={(e) => setAssignForm({ ...assignForm, maxSizeMB: e.target.value })} />
                  </div>
                  <div className="flex justify-end gap-2 md:col-span-2">
                    <button type="button" className="btn btn-secondary" onClick={() => setShowAssignForm(false)}>Vazgeç</button>
                    <button className="btn btn-primary" disabled={busy}>Ödevi Oluştur</button>
                  </div>
                </form>
              )}

              {aLoading ? (
                <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-indigo-600" /></div>
              ) : assignments.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">Bu derste henüz ödev yok.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {assignments.map((a) => {
                    const past = new Date(a.deadline).getTime() < Date.now();
                    const link = role === 'student' ? `/assignments/${a.id}` : role === 'teacher' ? `/grading/${a.id}` : null;
                    const content = (
                      <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <p className="font-medium">{a.title}</p>
                          <p className="text-xs text-slate-500">Son teslim: {fmt(a.deadline)}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          {role === 'student' && a.mySubmission && (
                            <span className="badge bg-emerald-100 text-emerald-700">
                              {a.mySubmission.grade != null ? `Not: ${a.mySubmission.grade}` : 'Teslim edildi'}
                            </span>
                          )}
                          {role === 'student' && !a.mySubmission && (
                            <span className={`badge ${past ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>
                              {past ? 'Süre doldu' : 'Teslim bekliyor'}
                            </span>
                          )}
                          {role !== 'student' && (
                            <span className="badge bg-slate-100 text-slate-600">{a.submittedCount} teslim</span>
                          )}
                          {role !== 'student' && (
                            <span className={`badge ${past ? 'bg-slate-200 text-slate-600' : 'bg-indigo-100 text-indigo-700'}`}>
                              {past ? 'Kapandı' : 'Açık'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                    return (
                      <li key={a.id}>
                        {link ? (
                          <Link to={link} className="block rounded-lg px-2 transition hover:bg-slate-50">{content}</Link>
                        ) : (
                          <div className="px-2">{content}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}