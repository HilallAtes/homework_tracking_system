// Ders adını dış kaynaklarda aranacak İngilizce anahtar kelimelere çevirir.
// Crossref ve arXiv içeriği büyük ölçüde İngilizce olduğu için Türkçe ders adları
// doğrudan aranınca sonuç az ve alakasız çıkıyor; sık derslerin karşılığı burada tutulur.

function normalize(text) {
  return String(text || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Sıra önemli: daha özel eşleşmeler üstte.
const TOPICS = [
  { match: ['guvenli', 'cyber', 'security', 'kriptoloji', 'kriptografi', 'cryptograph', 'etik hack', 'adli bilisim', 'sizma testi'], query: 'cyber security', arxivCategory: 'cs.CR', security: true },
  { match: ['makine ogrenme', 'machine learning'], query: 'machine learning', arxivCategory: 'cs.LG' },
  { match: ['derin ogrenme', 'deep learning'], query: 'deep learning', arxivCategory: 'cs.LG' },
  { match: ['yapay zeka', 'artificial intelligence'], query: 'artificial intelligence', arxivCategory: 'cs.AI' },
  { match: ['dogal dil', 'natural language'], query: 'natural language processing', arxivCategory: 'cs.CL' },
  { match: ['goruntu isleme', 'bilgisayarli goru', 'computer vision', 'image processing'], query: 'computer vision', arxivCategory: 'cs.CV' },
  { match: ['veri bilimi', 'veri madenciligi', 'data science', 'data mining', 'buyuk veri', 'big data'], query: 'data mining', arxivCategory: 'cs.DB' },
  { match: ['veritabani', 'veri tabani', 'database'], query: 'database systems', arxivCategory: 'cs.DB',
    articleQuery: 'relational database query processing', keywords: ['database', 'sql', 'query', 'queries', 'transaction', 'relational', 'nosql', 'index'] },
  { match: ['yazilim muhendisligi', 'software engineering', 'yazilim test', 'software testing'], query: 'software engineering', arxivCategory: 'cs.SE',
    keywords: ['software', 'requirement', 'testing', 'code review', 'agile', 'devops', 'refactoring'] },
  { match: ['bilgisayar aglari', 'ag teknolojileri', 'computer network', 'networking'], query: 'computer networks', arxivCategory: 'cs.NI' },
  { match: ['isletim sistem', 'operating system'], query: 'operating systems', arxivCategory: 'cs.OS' },
  { match: ['dagitik sistem', 'bulut bilisim', 'distributed system', 'cloud computing'], query: 'distributed cloud computing', arxivCategory: 'cs.DC' },
  { match: ['algoritma', 'veri yapilari', 'algorithm', 'data structure'], query: 'algorithms data structures', arxivCategory: 'cs.DS' },
  { match: ['web programlama', 'web gelistirme', 'web teknolojileri', 'web development'], query: 'web application development', arxivCategory: 'cs.SE' },
  { match: ['mobil programlama', 'mobil uygulama', 'mobile'], query: 'mobile application development', arxivCategory: 'cs.SE' },
  { match: ['programlama dilleri', 'programming language', 'derleyici', 'compiler'], query: 'programming languages compilers', arxivCategory: 'cs.PL' },
  { match: ['nesne yonelimli', 'object oriented'], query: 'object-oriented programming', arxivCategory: 'cs.SE' },
  { match: ['insan bilgisayar', 'kullanici deneyimi', 'human computer', 'user experience'], query: 'human-computer interaction', arxivCategory: 'cs.HC' },
  { match: ['robotik', 'robotics'], query: 'robotics', arxivCategory: 'cs.RO' },
  { match: ['bilgisayar grafik', 'computer graphics'], query: 'computer graphics', arxivCategory: 'cs.GR' },
  { match: ['ayrik matematik', 'discrete math'], query: 'discrete mathematics', arxivCategory: 'math.CO' },
  { match: ['olasilik', 'istatistik', 'probability', 'statistics'], query: 'probability statistics', arxivCategory: 'stat.ME' },
  { match: ['lineer cebir', 'dogrusal cebir', 'linear algebra'], query: 'linear algebra', arxivCategory: 'math.RA' },
];

/**
 * Ders adından (ve koduyla) arama konusunu çıkarır.
 * Bilinen konu yoksa Türkçe karakterleri sadeleştirilmiş ders adı aranır.
 */
function resolveTopic(course) {
  const haystack = ` ${normalize(course.name)} `;
  const topic = TOPICS.find((t) => t.match.some((m) => haystack.includes(m)));
  if (topic) {
    return {
      query: topic.query,
      articleQuery: topic.articleQuery || topic.query,
      keywords: topic.keywords || [],
      arxivCategory: topic.arxivCategory,
      security: Boolean(topic.security),
      matched: true,
    };
  }
  const query = normalize(course.name) || 'computer science';
  return { query, articleQuery: query, keywords: [], arxivCategory: null, security: false, matched: false };
}

module.exports = { resolveTopic, normalize, TOPICS };
