import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, KeyRound, Library, Plus, Users } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import { useAuth } from '../context/AuthContext';
import Spinner from '../components/Spinner';

const emptyCourse = { code: '', name: '', term: '' };

export default function Courses() {
  const { role } = useAuth();
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyCourse);
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const { items } = await services.getCourses();
      setCourses(items);
      setError('');
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createCourse = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { course } = await services.createCourse({
        code: form.code.trim(),
        name: form.name.trim(),
        term: form.term.trim(),
      });
      toast('success', `Ders oluşturuldu. Katılma kodu: ${course.joinCode}`);
      setForm(emptyCourse);
      setShowForm(false);
      await load();
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const join = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { course } = await services.joinCourse(joinCode.trim());
      toast('success', `"${course.name}" dersine katıldınız.`);
      setJoinCode('');
      await load();
    } catch (err) {
      toast('error', getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Spinner />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">{role === 'admin' ? 'Tüm Dersler' : 'Derslerim'}</h1>
          <p className="text-sm text-slate-500">
            {role === 'student' && 'Kayıtlı olduğunuz dersler. Ödevleri görmek için bir derse tıklayın.'}
            {role === 'instructor' && 'Verdiğiniz dersler. Ödev eklemek için bir derse tıklayın.'}
            {role === 'admin' && 'Sistemdeki tüm dersler.'}
          </p>
        </div>

        {role === 'student' && (
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Link to="/catalog" className="btn btn-secondary shrink-0" data-testid="open-catalog">
              <Library className="h-4 w-4" /> Ders Kataloğu
            </Link>
            <form onSubmit={join} className="flex w-full gap-2 sm:w-auto" data-testid="join-form">
              <div className="relative min-w-0 flex-1">
                <KeyRound className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  className="input !pl-9 uppercase"
                  placeholder="Katılma kodu"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  required
                  data-testid="join-code"
                />
              </div>
              <button className="btn btn-primary shrink-0" disabled={busy} data-testid="join-submit">
                Derse Katıl
              </button>
            </form>
          </div>
        )}

        {role === 'instructor' && (
          <button className="btn btn-primary" onClick={() => setShowForm((s) => !s)} data-testid="new-course">
            <Plus className="h-4 w-4" /> Yeni Ders
          </button>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {role === 'instructor' && showForm && (
        <form onSubmit={createCourse} className="card grid gap-4 md:grid-cols-3" data-testid="course-form">
          <div>
            <label className="label" htmlFor="ccode">
              Ders kodu
            </label>
            <input
              id="ccode"
              required
              className="input"
              placeholder="CEN317"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
          </div>
          <div>
            <label className="label" htmlFor="cname">
              Ders adı
            </label>
            <input
              id="cname"
              required
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <label className="label" htmlFor="cterm">
              Dönem
            </label>
            <input
              id="cterm"
              required
              className="input"
              placeholder="2026 Güz"
              value={form.term}
              onChange={(e) => setForm({ ...form, term: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 md:col-span-3">
            <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>
              Vazgeç
            </button>
            <button className="btn btn-primary" disabled={busy} data-testid="course-submit">
              Dersi Oluştur
            </button>
          </div>
        </form>
      )}

      {courses.length === 0 ? (
        <div className="card py-12 text-center text-slate-500">
          <BookOpen className="mx-auto mb-3 h-10 w-10 text-slate-300" />
          {role === 'student' ? (
            <>
              Henüz bir derse kayıtlı değilsiniz.{' '}
              <Link to="/catalog" className="font-medium text-indigo-700 hover:underline">
                Ders Kataloğu
              </Link>
              &apos;ndan seçerek ya da yukarıdan katılma kodu ile katılın.
            </>
          ) : (
            'Henüz ders bulunmuyor.'
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="course-list">
          {courses.map((c) => (
            <Link
              key={c.id}
              to={`/courses/${c.id}`}
              className="card block transition hover:shadow-md"
              data-testid="course-card"
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <h3 className="font-semibold">{c.name}</h3>
                <span className="badge bg-indigo-50 font-mono text-indigo-700">{c.code}</span>
              </div>
              <p className="text-sm text-slate-500">{c.term}</p>
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-500">
                <span className="flex items-center gap-1">
                  <Users className="h-3.5 w-3.5" /> {c.studentCount} öğrenci
                </span>
                <span>{c.instructor?.fullName}</span>
              </div>
              {c.joinCode && (
                <p className="mt-2 text-xs text-slate-500">
                  Katılma kodu: <span className="font-mono font-semibold text-indigo-700">{c.joinCode}</span>
                </p>
              )}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
