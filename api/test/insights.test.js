// Ders kaynak önerileri ve güncel gelişmeler (makale/arXiv/CISA KEV).
// Dış servisler taklit edilir (global fetch); ağ bağlantısı gerekmez. Yetki testleri gerçek veritabanı ister.
const request = require('supertest');
const app = require('../src/app');
const { pool } = require('../src/db');
const { signToken } = require('../src/middleware');
const insights = require('../src/services/insights');
const { TtlCache } = require('../src/services/insights/cache');
const { resolveTopic, normalize } = require('../src/services/insights/topics');
const { parseCrossref, parseArxiv, parseKev, rankCrossref, KEV_URLS } = require('../src/services/insights/sources');

const DOMAIN = '@insights-test.local';

const CROSSREF = {
  message: {
    items: [
      {
        DOI: '10.1000/ABC.1',
        title: ['A <i>Survey</i> of Intrusion &amp; Detection'],
        author: [{ given: 'Ada', family: 'Lovelace' }, { family: 'Turing' }, { given: 'C' , family: 'D' }, { given: 'E', family: 'F' }, { given: 'G', family: 'H' }],
        'container-title': ['Computers & Security'],
        issued: { 'date-parts': [[2024, 3]] },
        'is-referenced-by-count': 42,
      },
      { DOI: '10.1000/notitle', title: [] },
    ],
  },
};

const ARXIV = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>arXiv Query</title>
  <entry>
    <id>http://arxiv.org/abs/2612.01234v1</id>
    <published>2026-12-16T10:00:00Z</published>
    <title>Fuzzing   Large
      Language Models</title>
    <summary>We study &lt;b&gt;fuzzing&lt;/b&gt; of LLM agents.</summary>
    <author><name>Jane Doe</name></author>
    <author><name>John Roe</name></author>
    <arxiv:primary_category xmlns:arxiv="http://arxiv.org/schemas/atom" term="cs.CR"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2612.00001v2</id>
    <published>2026-12-10T10:00:00Z</published>
    <title>Older Paper</title>
    <summary>Old.</summary>
    <author><name>X</name></author>
  </entry>
</feed>`;

const KEV = {
  vulnerabilities: [
    { cveID: 'CVE-2020-1', vendorProject: 'Old', product: 'P', vulnerabilityName: 'Old Bug', dateAdded: '2021-11-03', shortDescription: 'old', knownRansomwareCampaignUse: 'Unknown' },
    { cveID: 'CVE-2026-9999', vendorProject: 'Acme', product: 'Gateway', vulnerabilityName: 'Acme Gateway RCE', dateAdded: '2026-12-17', shortDescription: 'Remote code execution.', knownRansomwareCampaignUse: 'Known' },
  ],
};

function response(body, { status = 200, text = false } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (text ? body : JSON.stringify(body)),
  };
}

function mockFetch(handler) {
  return jest.spyOn(global, 'fetch').mockImplementation(async (url) => handler(String(url)));
}

function defaultHandler(url) {
  if (url.startsWith('https://api.crossref.org/')) return response(CROSSREF);
  if (url.startsWith('https://export.arxiv.org/')) return response(ARXIV, { text: true });
  if (KEV_URLS.includes(url)) return response(KEV);
  throw new Error(`beklenmeyen adres ${url}`);
}

describe('konu eşleme', () => {
  test('Türkçe karakterleri sadeleştirir', () => {
    expect(normalize('Siber Güvenliğe Giriş')).toBe('siber guvenlige giris');
    expect(normalize('İŞLETİM SİSTEMLERİ')).toBe('isletim sistemleri');
  });

  test('bilinen dersleri İngilizce konuya çevirir', () => {
    expect(resolveTopic({ name: 'Siber Güvenlik' })).toMatchObject({ query: 'cyber security', security: true, arxivCategory: 'cs.CR' });
    expect(resolveTopic({ name: 'Bilgi Güvenliği ve Kriptoloji' }).security).toBe(true);
    expect(resolveTopic({ name: 'Yazılım Mühendisliği' })).toMatchObject({ query: 'software engineering', security: false });
    expect(resolveTopic({ name: 'Veritabanı Yönetim Sistemleri' }).query).toBe('database systems');
  });

  test('bilinmeyen derste ders adını arar', () => {
    expect(resolveTopic({ name: 'Kuantum Hesaplama' })).toMatchObject({ query: 'kuantum hesaplama', matched: false, arxivCategory: null });
  });
});

describe('ayrıştırıcılar', () => {
  test('Crossref: etiketleri temizler, DOI bağlantısı kurar, eksik kayıtları atar', () => {
    const items = parseCrossref(CROSSREF);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      title: 'A Survey of Intrusion & Detection',
      url: 'https://doi.org/10.1000/ABC.1',
      venue: 'Computers & Security',
      year: 2024,
      citations: 42,
      moreAuthors: 1,
    });
    expect(items[0].authors).toEqual(['Ada Lovelace', 'Turing', 'C D', 'E F']);
  });

  test('Crossref sıralama: alakasız ve editöryal kayıtları eler, atfa göre sıralar', () => {
    const mk = (title, citations) => ({ title, citations });
    const items = [
      mk('Editorial Board', 0),
      mk('Appreciation to reviewers of 2025', 0),
      mk('Marginalized context in information research', 50),
      mk('Indexing in database systems', 3),
      mk('Database system benchmarks', 10),
      mk('Distributed database systems survey', 7),
    ];
    expect(rankCrossref(items, 'database systems', 8).map((a) => a.citations)).toEqual([10, 7, 3]);
    // başlık eşleşmesi azsa ilgiye göre sıra korunur, editöryaller yine elenir
    expect(rankCrossref(items, 'kuantum hesaplama', 2).map((a) => a.title)).toEqual([
      'Marginalized context in information research',
      'Indexing in database systems',
    ]);
  });

  test('Crossref sıralama: konu anahtar kelimeleri dergi adı eşleşmelerini eler, tekrarları siler', () => {
    const mk = (title, citations) => ({ title, citations });
    const items = [
      mk("The Philosopher's Corner", 9),
      mk("The Philosopher's Corner", 9),
      mk('Information systems research agenda', 40),
      mk('Offset-value coding in database query execution', 0),
      mk('Bag query containment', 10),
      mk('Relational diagrams for SQL', 7),
    ];
    const ranked = rankCrossref(items, 'database systems', 8, ['database', 'sql', 'query']);
    expect(ranked.map((a) => a.citations)).toEqual([10, 7, 0]);
  });

  test('konu çözümü: makale araması ve anahtar kelimeler döner', () => {
    const t = resolveTopic({ name: 'Veritabanı Yönetim Sistemleri' });
    expect(t.articleQuery).toBe('relational database query processing');
    expect(t.keywords).toContain('sql');
    expect(resolveTopic({ name: 'Kuantum Hesaplama' })).toMatchObject({ articleQuery: 'kuantum hesaplama', keywords: [] });
  });

  test('arXiv: Atom girdilerini okur, https bağlantısı verir', () => {
    const items = parseArxiv(ARXIV);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      title: 'Fuzzing Large Language Models',
      summary: 'We study fuzzing of LLM agents.',
      url: 'https://arxiv.org/abs/2612.01234v1',
      authors: ['Jane Doe', 'John Roe'],
      category: 'cs.CR',
      publishedAt: '2026-12-16T10:00:00Z',
    });
  });

  test('KEV: en yeni eklenen açıklar önce, NVD bağlantısıyla', () => {
    const items = parseKev(KEV, { limit: 5 });
    expect(items.map((i) => i.cve)).toEqual(['CVE-2026-9999', 'CVE-2020-1']);
    expect(items[0]).toMatchObject({ url: 'https://nvd.nist.gov/vuln/detail/CVE-2026-9999', ransomware: true, vendor: 'Acme' });
  });

  test('bozuk girdide boş liste döner', () => {
    expect(parseCrossref(null)).toEqual([]);
    expect(parseArxiv('<html>hata</html>')).toEqual([]);
    expect(parseKev({})).toEqual([]);
  });
});

describe('önbellek', () => {
  test('süre dolana kadar tekrar yüklemez, aynı anki istekleri birleştirir', async () => {
    let now = 0;
    const cache = new TtlCache({ now: () => now });
    const loader = jest.fn(async () => 'v');
    await Promise.all([cache.get('k', 1000, loader), cache.get('k', 1000, loader)]);
    await cache.get('k', 1000, loader);
    expect(loader).toHaveBeenCalledTimes(1);
    now = 2000;
    await cache.get('k', 1000, loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test('kaynak hata verirse eski veriyi stale olarak döner', async () => {
    let now = 0;
    const cache = new TtlCache({ now: () => now });
    await cache.get('k', 1000, async () => 'eski');
    now = 5000;
    const r = await cache.get('k', 1000, async () => { throw new Error('kapalı'); });
    expect(r).toMatchObject({ value: 'eski', stale: true });
  });

  test('en fazla maxEntries kayıt tutar', async () => {
    const cache = new TtlCache({ maxEntries: 2 });
    for (const k of ['a', 'b', 'c']) await cache.get(k, 1000, async () => k);
    expect([...cache.entries.keys()]).toEqual(['b', 'c']);
  });
});

describe('GET /api/courses/:id/articles ve /developments', () => {
  let hoca; let hoca2; let ali; let veli; let admin; let secCourse; let seCourse;

  async function createUser(name, role) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO users (email, full_name, password_hash, role)
       VALUES ($1, $2, 'h', $3) RETURNING id, email, full_name, role, is_active, created_at`,
      [`${name}${DOMAIN}`, name, role],
    );
    return { ...row, token: signToken(row).token };
  }

  async function createCourse(owner, code, name) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO courses (code, name, term, instructor_id, join_code)
       VALUES ($1, $2, '2026 Güz', $3, $4) RETURNING id`,
      [code, name, owner.id, `I${Math.random().toString(36).slice(2, 9).toUpperCase()}`],
    );
    return row.id;
  }

  async function cleanup() {
    await pool.query('DELETE FROM courses WHERE instructor_id IN (SELECT id FROM users WHERE email LIKE $1)', [`%${DOMAIN}`]);
    await pool.query('DELETE FROM users WHERE email LIKE $1', [`%${DOMAIN}`]);
  }

  const get = (u, path) => request(app).get(path).set({ Authorization: `Bearer ${u.token}` });

  beforeAll(async () => {
    await cleanup();
    hoca = await createUser('hoca', 'instructor');
    hoca2 = await createUser('hoca2', 'instructor');
    ali = await createUser('ali', 'student');
    veli = await createUser('veli', 'student');
    admin = await createUser('admin', 'admin');
    secCourse = await createCourse(hoca, 'SEC401', 'Siber Güvenlik');
    seCourse = await createCourse(hoca, 'SE301', 'Yazılım Mühendisliği');
    await pool.query('INSERT INTO enrollments (course_id, student_id) VALUES ($1, $2), ($3, $2)', [secCourse, ali.id, seCourse]);
  });

  afterAll(async () => {
    await cleanup();
    await pool.end();
  });

  beforeEach(() => {
    insights.cache.clear();
    delete process.env.INSIGHTS_DISABLED;
  });

  afterEach(() => jest.restoreAllMocks());

  test('kayıtlı öğrenci makale önerilerini görür; Crossref İngilizce konu ile sorgulanır', async () => {
    const f = mockFetch(defaultHandler);
    const res = await get(ali, `/api/courses/${secCourse}/articles`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ topic: 'cyber security', unavailable: false, stale: false, sources: ['Crossref'] });
    expect(res.body.items[0]).toMatchObject({ title: 'A Survey of Intrusion & Detection', source: 'Crossref' });
    const url = new URL(f.mock.calls[0][0]);
    expect(url.searchParams.get('query.bibliographic')).toBe('cyber security');
    expect(url.searchParams.get('filter')).toMatch(/type:journal-article,has-abstract:true,from-pub-date:\d{4}-01-01/);
  });

  test('ikinci istek önbellekten gelir', async () => {
    const f = mockFetch(defaultHandler);
    await get(ali, `/api/courses/${secCourse}/articles`);
    await get(hoca, `/api/courses/${secCourse}/articles`);
    expect(f).toHaveBeenCalledTimes(1);
  });

  test('güvenlik dersinde CISA KEV ve arXiv birleşik, tarihe göre sıralı', async () => {
    const f = mockFetch(defaultHandler);
    const res = await get(hoca, `/api/courses/${secCourse}/developments`);
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('security');
    expect(res.body.items.map((i) => i.source)).toEqual(['CISA KEV', 'arXiv', 'arXiv', 'CISA KEV']);
    expect(res.body.items[0].cve).toBe('CVE-2026-9999');
    const arxivCall = f.mock.calls.map((c) => String(c[0])).find((u) => u.includes('arxiv'));
    expect(arxivCall).toContain('search_query=cat:cs.CR');
  });

  test('CISA ana adresi kapalıysa GitHub yansısı kullanılır', async () => {
    mockFetch((url) => (url === KEV_URLS[0] ? response({}, { status: 503 }) : defaultHandler(url)));
    const res = await get(hoca, `/api/courses/${secCourse}/developments`);
    expect(res.body.items.some((i) => i.source === 'CISA KEV')).toBe(true);
  });

  test('güvenlik dışı derste yalnızca alanın son arXiv çalışmaları gelir', async () => {
    const f = mockFetch(defaultHandler);
    const res = await get(ali, `/api/courses/${seCourse}/developments`);
    expect(res.body).toMatchObject({ kind: 'research', topic: 'software engineering', sources: ['arXiv'] });
    expect(f.mock.calls.every((c) => String(c[0]).includes('cat:cs.SE'))).toBe(true);
  });

  test('dış servis kapalıysa 200 + boş liste + unavailable döner', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockFetch(() => { throw new Error('ağ yok'); });
    const res = await get(ali, `/api/courses/${secCourse}/articles`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ items: [], unavailable: true });
  });

  test('INSIGHTS_DISABLED=true iken dışarı istek atılmaz', async () => {
    process.env.INSIGHTS_DISABLED = 'true';
    const f = mockFetch(defaultHandler);
    const res = await get(ali, `/api/courses/${secCourse}/developments`);
    expect(res.body.unavailable).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  test('admin görebilir', async () => {
    mockFetch(defaultHandler);
    expect((await get(admin, `/api/courses/${seCourse}/articles`)).status).toBe(200);
  });

  test('kayıtsız öğrenci ve başka eğitmen 403 alır', async () => {
    const f = mockFetch(defaultHandler);
    expect((await get(veli, `/api/courses/${secCourse}/articles`)).status).toBe(403);
    expect((await get(hoca2, `/api/courses/${secCourse}/developments`)).status).toBe(403);
    expect(f).not.toHaveBeenCalled();
  });

  test('olmayan ders 404, geçersiz kimlik 400, oturumsuz 401', async () => {
    expect((await get(hoca, '/api/courses/999999999/articles')).status).toBe(404);
    expect((await get(hoca, '/api/courses/abc/articles')).status).toBe(400);
    expect((await request(app).get(`/api/courses/${secCourse}/articles`)).status).toBe(401);
  });
});
