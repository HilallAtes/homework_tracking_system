// Dış kaynak istemcileri. Hepsi ücretsiz ve anahtar gerektirmez:
// - Crossref REST API: hakemli makale üst verisi (https://api.crossref.org)
// - arXiv API: en yeni ön baskılar (https://export.arxiv.org/api)
// - CISA KEV: aktif olarak istismar edilen güvenlik açıkları kataloğu (JSON)
const USER_AGENT = 'odev-takip-sistemi/0.1 (egitim projesi)';
const TIMEOUT_MS = Number(process.env.INSIGHTS_TIMEOUT_MS) || 8000;
const CROSSREF_TIMEOUT_MS = Number(process.env.INSIGHTS_CROSSREF_TIMEOUT_MS) || 20000;

const KEV_URLS = [
  'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json',
  // CISA'nın GitHub'daki resmî yansısı: ana adres yanıt vermezse
  'https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json',
];

async function httpGet(url, { accept = 'application/json', timeoutMs = TIMEOUT_MS } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: accept },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`${new URL(url).host} ${res.status}`);
  }
  return res;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

// Başlıklardaki JATS/HTML etiketlerini (<i>, <sub>…) ve fazla boşlukları temizler
function cleanText(text) {
  const strip = (t) => t.replace(/<[^>]+>/g, ' ');
  return strip(decodeEntities(strip(String(text || '')))).replace(/\s+/g, ' ').trim();
}

function truncate(text, max) {
  if (!text || text.length <= max) return text || '';
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function safeHttpUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/* ---------- Crossref ---------- */

function parseCrossref(json) {
  const items = json?.message?.items || [];
  return items
    .map((it) => {
      const parts = it.issued?.['date-parts']?.[0] || it.published?.['date-parts']?.[0] || [];
      const authors = (it.author || [])
        .map((a) => cleanText([a.given, a.family].filter(Boolean).join(' ') || a.name))
        .filter(Boolean);
      return {
        id: `doi:${String(it.DOI || '').toLowerCase()}`,
        title: cleanText(Array.isArray(it.title) ? it.title[0] : it.title),
        authors: authors.slice(0, 4),
        moreAuthors: Math.max(0, authors.length - 4),
        venue: cleanText((it['container-title'] || [])[0]) || null,
        year: Number.isInteger(parts[0]) ? parts[0] : null,
        url: safeHttpUrl(it.DOI ? `https://doi.org/${it.DOI}` : it.URL),
        citations: Number.isInteger(it['is-referenced-by-count']) ? it['is-referenced-by-count'] : null,
        source: 'Crossref',
      };
    })
    .filter((a) => a.title && a.url);
}

// Crossref sonuçlarında makale olmayan kayıtlar (editöryal, hakem teşekkürü vb.) çıkarılır
const CROSSREF_JUNK = /^(editorial( board)?|front matter|back matter|issue information|table of contents|index|erratum|corrigendum|retraction|reviewers?|appreciation|acknowledg\w*)\b/i;

function keywordStems(query) {
  return query
    .toLowerCase()
    .split(/[\s-]+/)
    .filter((w) => w.length >= 3)
    .map((w) => w.replace(/s$/, ''));
}

/**
 * İlgiye göre ilk ~40 kaydı alır ve başlığa göre puanlar:
 *   2 = konunun tüm kelimeleri başlıkta, 1 = konuya özgü anahtar kelimelerden biri başlıkta.
 * Puanı 0 olanlar (ör. yalnızca dergi adı eşleştiği için gelen "ACM SIGMIS Database" yazıları) elenir,
 * kalanlar puan ve atıf sayısına göre sıralanır. Eşleşme çok az kalırsa (bilinmeyen Türkçe ders adı gibi)
 * ilgiye göre sıra korunur. Aynı başlık iki kez gösterilmez.
 */
function rankCrossref(items, query, rows, keywords = []) {
  const seen = new Set();
  const clean = items.filter((a) => {
    const key = a.title.toLowerCase();
    if (CROSSREF_JUNK.test(a.title) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const stems = keywordStems(query);
  const extra = keywords.map((k) => k.toLowerCase());
  const score = (a) => {
    const t = a.title.toLowerCase();
    if (stems.every((w) => t.includes(w))) return 2;
    return extra.some((k) => t.includes(k)) ? 1 : 0;
  };
  const onTopic = clean.map((a) => ({ a, s: score(a) })).filter((x) => x.s > 0);
  if (onTopic.length >= 3) {
    return onTopic
      .sort((x, y) => y.s - x.s || (y.a.citations ?? 0) - (x.a.citations ?? 0))
      .slice(0, rows)
      .map((x) => x.a);
  }
  return clean.slice(0, rows);
}

async function fetchCrossref(query, { rows = 8, fromYear, searchQuery = query, keywords = [] } = {}) {
  const params = new URLSearchParams({
    'query.bibliographic': searchQuery,
    rows: '40',
    filter: `type:journal-article,has-abstract:true,from-pub-date:${fromYear}-01-01`,
    sort: 'relevance',
    select: 'DOI,title,author,container-title,issued,published,URL,is-referenced-by-count',
  });
  if (process.env.CROSSREF_MAILTO) params.set('mailto', process.env.CROSSREF_MAILTO);
  // Crossref'in herkese açık havuzu bazen 10 sn'yi aşıyor; sonuç 24 saat önbellekte kaldığı için uzun bekleme sorun değil
  const res = await httpGet(`https://api.crossref.org/works?${params}`, { timeoutMs: CROSSREF_TIMEOUT_MS });
  return rankCrossref(parseCrossref(await res.json()), query, rows, keywords);
}

/* ---------- arXiv ---------- */

function tag(block, name) {
  const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(block);
  return m ? m[1] : '';
}

function parseArxiv(xml) {
  const entries = String(xml).split('<entry>').slice(1).map((e) => e.split('</entry>')[0]);
  return entries
    .map((e) => {
      const absUrl = cleanText(tag(e, 'id')).replace(/^http:/, 'https:');
      const authors = [...e.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/g)].map((m) => cleanText(m[1]));
      const published = cleanText(tag(e, 'published'));
      const category = /<arxiv:primary_category[^>]*term="([^"]+)"/.exec(e)?.[1] || null;
      return {
        id: `arxiv:${absUrl.split('/abs/')[1] || absUrl}`,
        title: cleanText(tag(e, 'title')),
        summary: truncate(cleanText(tag(e, 'summary')), 280),
        authors: authors.slice(0, 4),
        moreAuthors: Math.max(0, authors.length - 4),
        publishedAt: published || null,
        category,
        url: safeHttpUrl(absUrl),
        source: 'arXiv',
      };
    })
    .filter((a) => a.title && a.url);
}

async function fetchArxiv(query, { category, max = 8, sortBy = 'submittedDate' } = {}) {
  // Kategori biliniyorsa alanın en yeni çalışmaları, bilinmiyorsa anahtar kelime araması
  const search = category
    ? `cat:${encodeURIComponent(category)}`
    : query.split(/\s+/).filter(Boolean).map((w) => `all:${encodeURIComponent(w)}`).join('+AND+');
  const url = `https://export.arxiv.org/api/query?search_query=${search}`
    + `&sortBy=${sortBy}&sortOrder=descending&max_results=${category ? max * 3 : max}`;
  const res = await httpGet(url, { accept: 'application/atom+xml' });
  const items = parseArxiv(await res.text());
  if (!category) return items.slice(0, max);
  // cat: araması başka alanların çapraz listelediği yazıları da getirir (ör. biyoloji, iklim);
  // asıl kategorisi bu alan olanlar öne alınır, yeterince yoksa geri kalanla tamamlanır
  const primary = items.filter((a) => a.category === category);
  return [...primary, ...items.filter((a) => a.category !== category)].slice(0, max);
}

/* ---------- CISA KEV ---------- */

function parseKev(json, { limit = 10 } = {}) {
  const vulns = Array.isArray(json?.vulnerabilities) ? json.vulnerabilities : [];
  return [...vulns]
    .filter((v) => v && v.cveID && v.dateAdded)
    .sort((a, b) => (a.dateAdded < b.dateAdded ? 1 : a.dateAdded > b.dateAdded ? -1 : 0))
    .slice(0, limit)
    .map((v) => ({
      id: `cve:${v.cveID}`,
      title: cleanText(v.vulnerabilityName) || v.cveID,
      summary: truncate(cleanText(v.shortDescription), 280),
      cve: v.cveID,
      vendor: cleanText(v.vendorProject) || null,
      product: cleanText(v.product) || null,
      publishedAt: v.dateAdded,
      ransomware: v.knownRansomwareCampaignUse === 'Known',
      url: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(v.cveID)}`,
      source: 'CISA KEV',
    }));
}

async function fetchKev(opts) {
  let lastErr;
  for (const url of KEV_URLS) {
    try {
      const res = await httpGet(url);
      return parseKev(await res.json(), opts);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

module.exports = {
  fetchCrossref,
  fetchArxiv,
  fetchKev,
  parseCrossref,
  parseArxiv,
  parseKev,
  rankCrossref,
  cleanText,
  KEV_URLS,
};
