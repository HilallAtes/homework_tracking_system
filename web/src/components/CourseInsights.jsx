// Ders sayfası: "Kaynak önerileri" (Crossref makaleleri) ve "Güncel gelişmeler"
// (güvenlik derslerinde CISA KEV + arXiv, diğer derslerde alanın en yeni arXiv çalışmaları).
// Sunucu dış kaynakları önbellekler; bu bileşen ders açıldığında bir kez ister,
// kullanıcı "Yenile" ile tekrar isteyebilir. Ödev listesini beklemesin diye ayrı yüklenir.
import { useCallback, useEffect, useState } from 'react';
import { BookOpen, ExternalLink, Newspaper, RefreshCw, ShieldAlert } from 'lucide-react';
import { services, getErrorMessage } from '../api/client';
import Spinner from './Spinner';

const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('tr-TR', { dateStyle: 'medium' }) : '');
const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString('tr-TR', { timeStyle: 'short' }) : '');

function authorLine(item) {
  if (!item.authors?.length) return '';
  return item.authors.join(', ') + (item.moreAuthors ? ` ve ${item.moreAuthors} diğer` : '');
}

function useFeed(loader) {
  const [state, setState] = useState({ loading: true, error: '', data: null });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      setState({ loading: false, error: '', data: await loader() });
    } catch (e) {
      setState({ loading: false, error: getErrorMessage(e), data: null });
    }
  }, [loader]);
  useEffect(() => {
    load();
  }, [load]);
  return [state, load];
}

function FeedCard({ title, icon: Icon, state, onRefresh, emptyText, testId, children }) {
  const { loading, error, data } = state;
  return (
    <section className="card min-w-0 space-y-3" data-testid={testId}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Icon className="h-5 w-5 shrink-0" /> {title}
          </h2>
          {data?.topic && (
            <p className="text-xs text-slate-500">
              Konu: <span className="font-medium">{data.topic}</span> • Kaynak: {data.sources?.join(', ')}
              {data.fetchedAt && ` • ${fmtTime(data.fetchedAt)} itibarıyla`}
            </p>
          )}
        </div>
        <button
          className="btn btn-secondary !px-2 !py-1 text-xs"
          onClick={onRefresh}
          disabled={loading}
          aria-label={`${title} yenile`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {loading && !data ? (
        <Spinner small />
      ) : error ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      ) : data?.unavailable ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Dış kaynağa şu an ulaşılamıyor. Biraz sonra tekrar deneyin.
        </p>
      ) : !data?.items?.length ? (
        <p className="py-4 text-center text-sm text-slate-500">{emptyText}</p>
      ) : (
        <>
          {data.stale && (
            <p className="text-xs text-amber-700">Kaynak yanıt vermedi; son kaydedilen liste gösteriliyor.</p>
          )}
          <ul className="divide-y divide-slate-100">{data.items.map(children)}</ul>
        </>
      )}
    </section>
  );
}

function ItemLink({ item }) {
  return (
    <a
      href={item.url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-start gap-1 font-medium text-indigo-700 hover:underline"
    >
      <span>{item.title}</span>
      <ExternalLink className="mt-1 h-3 w-3 shrink-0" />
    </a>
  );
}

export default function CourseInsights({ courseId }) {
  const loadArticles = useCallback(() => services.getCourseArticles(courseId), [courseId]);
  const loadDevelopments = useCallback(() => services.getCourseDevelopments(courseId), [courseId]);
  const [articles, reloadArticles] = useFeed(loadArticles);
  const [developments, reloadDevelopments] = useFeed(loadDevelopments);
  const isSecurity = developments.data?.kind === 'security';

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <FeedCard
        title="Kaynak önerileri"
        icon={BookOpen}
        state={articles}
        onRefresh={reloadArticles}
        emptyText="Bu ders için makale bulunamadı."
        testId="course-articles"
      >
        {(a) => (
          <li key={a.id} className="py-2 text-sm" data-testid="article-item">
            <ItemLink item={a} />
            <p className="text-xs text-slate-500">
              {[authorLine(a), a.venue, a.year].filter(Boolean).join(' • ')}
              {a.citations != null && ` • ${a.citations} atıf`}
            </p>
          </li>
        )}
      </FeedCard>

      <FeedCard
        title={isSecurity ? 'Güncel güvenlik gelişmeleri' : 'Alandaki son çalışmalar'}
        icon={isSecurity ? ShieldAlert : Newspaper}
        state={developments}
        onRefresh={reloadDevelopments}
        emptyText="Şu an gösterilecek gelişme yok."
        testId="course-developments"
      >
        {(d) => (
          <li key={d.id} className="space-y-0.5 py-2 text-sm" data-testid="development-item">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`badge ${d.source === 'CISA KEV' ? 'bg-red-100 text-red-700' : 'bg-slate-200 text-slate-600'}`}
              >
                {d.source === 'CISA KEV' ? d.cve : d.source}
              </span>
              {d.ransomware && <span className="badge bg-red-600 text-white">Fidye yazılımında kullanıldı</span>}
              <span className="text-xs text-slate-500">{fmtDay(d.publishedAt)}</span>
            </div>
            <ItemLink item={d} />
            {d.summary && <p className="line-clamp-2 text-xs text-slate-600">{d.summary}</p>}
          </li>
        )}
      </FeedCard>
    </div>
  );
}
