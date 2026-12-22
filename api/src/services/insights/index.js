// Derse göre makale önerileri ve "güncel gelişmeler" akışı.
// Dış servisler yavaş veya kapalı olabilir; bu yüzden:
//   * sonuçlar önbellekte tutulur (makaleler 24 saat, gelişmeler 1 saat),
//   * kaynak hata verirse eski önbellek "stale" olarak döner,
//   * hiç veri yoksa uç 200 + boş liste + unavailable:true döner; ders sayfası bozulmaz.
const { TtlCache } = require('./cache');
const { resolveTopic } = require('./topics');
const sources = require('./sources');

const HOUR = 60 * 60 * 1000;
const ARTICLES_TTL_MS = Number(process.env.INSIGHTS_ARTICLES_TTL_MS) || 24 * HOUR;
const DEVELOPMENTS_TTL_MS = Number(process.env.INSIGHTS_DEVELOPMENTS_TTL_MS) || HOUR;

const cache = new TtlCache();

function isDisabled() {
  return process.env.INSIGHTS_DISABLED === 'true';
}

async function cached(key, ttl, loader) {
  if (isDisabled()) return { value: [], fetchedAt: null, stale: false, unavailable: true };
  try {
    return { ...(await cache.get(key, ttl, loader)), unavailable: false };
  } catch (err) {
    console.warn(`[insights] ${key} alınamadı: ${err.message}`);
    return { value: [], fetchedAt: null, stale: false, unavailable: true };
  }
}

async function getArticles(course) {
  const topic = resolveTopic(course);
  const fromYear = new Date().getUTCFullYear() - 5;
  const r = await cached(`articles:${topic.articleQuery}`, ARTICLES_TTL_MS, () =>
    sources.fetchCrossref(topic.query, {
      rows: 8, fromYear, searchQuery: topic.articleQuery, keywords: topic.keywords,
    }));
  return {
    topic: topic.query,
    items: r.value,
    fetchedAt: r.fetchedAt,
    stale: r.stale,
    unavailable: r.unavailable,
    sources: ['Crossref'],
  };
}

async function getDevelopments(course) {
  const topic = resolveTopic(course);
  const arxivKey = `arxiv:${topic.arxivCategory || topic.query}`;
  const tasks = [
    cached(arxivKey, DEVELOPMENTS_TTL_MS, () =>
      sources.fetchArxiv(topic.query, { category: topic.arxivCategory, max: topic.security ? 5 : 8 })),
  ];
  if (topic.security) {
    tasks.unshift(cached('kev', DEVELOPMENTS_TTL_MS, () => sources.fetchKev({ limit: 8 })));
  }
  const results = await Promise.all(tasks);
  const items = results
    .flatMap((r) => r.value)
    .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
  const fetchedTimes = results.map((r) => r.fetchedAt).filter(Boolean).sort();

  return {
    topic: topic.query,
    kind: topic.security ? 'security' : 'research',
    items,
    fetchedAt: fetchedTimes[0] || null,
    stale: results.some((r) => r.stale),
    unavailable: results.every((r) => r.unavailable),
    sources: topic.security ? ['CISA KEV', 'arXiv'] : ['arXiv'],
  };
}

module.exports = { getArticles, getDevelopments, cache, ARTICLES_TTL_MS, DEVELOPMENTS_TTL_MS };
