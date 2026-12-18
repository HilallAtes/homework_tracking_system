import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Library, Search, UserPlus, Users } from 'lucide-react';
import { services, getErrorMessage, toast } from '../api/client';
import Spinner from '../components/Spinner';

/* Öğrenci ders kataloğu: tüm dersler listelenir, katılma kodu yazmadan tek tıkla kayıt olunur */
export default function CourseCatalog() {
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const [enrollingId, setEnrollingId] = useState(null);

  const load = useCallback(async () => {
    try {
      const { items } = await services.getCourseCatalog();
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

  const terms = useMemo(() => [...new Set(courses.map((c) => c.term))], [courses]);

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr');
    return courses.filter(
      (c) =>
        (!term || c.term === term) &&
        (!q || [c.code, c.name, c.instructor?.fullName].some((v) => (v || '').toLocaleLowerCase('tr').includes(q))),
    );
  }, [courses, query, term]);

  const enroll = async (course) => {
    setEnrollingId(course.id);
    try {
      const { course: updated } = await services.enrollCourse(course.id);
      toast('success', `"${course.name}" dersine kaydoldunuz.`);
      setCourses((all) => all.map((c) => (c.id === course.id ? { ...c, ...updated, enrolled: true } : c)));
    } catch (err) {
      if (err?.response?.data?.error?.code === 'ALREADY_ENROLLED') {
        setCourses((all) => all.map((c) => (c.id === course.id ? { ...c, enrolled: true } : c)));
      }
      toast('error', getErrorMessage(err));
    } finally {
      setEnrollingId(null);
    }
  };

  if (loading) return <Spinner />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Ders Kataloğu</h1>
        <p className="text-sm text-slate-500">
          Açılan tüm dersler. Katılma kodu gerekmeden &quot;Kayıt Ol&quot; ile derse katılabilirsiniz.
        </p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            className="input !pl-9"
            placeholder="Ders kodu, adı veya eğitmen ara"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="catalog-search"
          />
        </div>
        {terms.length > 1 && (
          <select
            className="input sm:w-48"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            aria-label="Dönem"
            data-testid="catalog-term"
          >
            <option value="">Tüm dönemler</option>
            {terms.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {visible.length === 0 ? (
        <div className="card py-12 text-center text-slate-500" data-testid="catalog-empty">
          <Library className="mx-auto mb-3 h-10 w-10 text-slate-300" />
          {courses.length === 0 ? 'Henüz açılmış bir ders yok.' : 'Aramanıza uyan ders bulunamadı.'}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="catalog-list">
          {visible.map((c) => (
            <div key={c.id} className="card flex flex-col" data-testid="catalog-card">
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
              <div className="mt-4 flex items-center justify-end gap-2 pt-1">
                {c.enrolled ? (
                  <>
                    <span className="flex items-center gap-1 text-sm text-emerald-700" data-testid="catalog-enrolled">
                      <CheckCircle2 className="h-4 w-4" /> Kayıtlısınız
                    </span>
                    <Link to={`/courses/${c.id}`} className="btn btn-secondary">
                      Derse git
                    </Link>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={enrollingId !== null}
                    onClick={() => enroll(c)}
                    data-testid="catalog-enroll"
                  >
                    <UserPlus className="h-4 w-4" /> {enrollingId === c.id ? 'Kaydediliyor…' : 'Kayıt Ol'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
