// Benzerlik (intihal) kontrolü: bir ödevdeki öğrencilerin son teslimlerini birbiriyle karşılaştırır.
//
// Yöntem:
//   1. Dosyadan metin çıkarılır (pdf, docx/pptx/xlsx, metin/kod dosyaları, zip içindeki metin dosyaları).
//   2. Metin küçük harfe çevrilir, noktalama atılır ve kelimelere bölünür.
//   3. Ardışık 5 kelimelik parçalar (shingle) özetlenip kümeye konur.
//   4. Her öğrenci çifti için Jaccard benzerliği |A∩B| / |A∪B| ve kapsama oranı
//      |A∩B| / min(|A|,|B|) hesaplanır. Kapsama, kısa bir metnin uzun bir metnin
//      içine kopyalandığı durumu yakalar.
//   5. Aynı SHA-256 özetine sahip dosyalar, metni çıkarılamasa bile "birebir kopya" sayılır.
//
// Sonuç yalnızca eğitmene bir uyarıdır; karar eğitmenindir.
const fs = require('fs');
const JSZip = require('jszip');
const { TEXT_EXTENSIONS } = require('../files/signatures');

const SHINGLE_SIZE = 5;
const MIN_WORDS = 20; // daha kısa metinler karşılaştırılmaz (yanıltıcı yüksek oran verir)
const MAX_TEXT_CHARS = 300_000; // dosya başına incelenen en fazla karakter
const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_TEXT_BYTES = 5 * 1024 * 1024; // zip bombasına karşı açılan toplam metin
const MAX_SHARED_PHRASES = 3;
const MAX_PHRASE_CHARS = 200;

// ---------- Metin çıkarma ----------

const OFFICE_PARTS = {
  docx: /^word\/(document|footnotes|endnotes)\d*\.xml$/,
  pptx: /^ppt\/slides\/slide\d+\.xml$/,
  xlsx: /^xl\/sharedStrings\.xml$/,
};

function decodeXmlText(xml) {
  return xml
    .replace(/<\/(w:p|a:p|si)>/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

function extOf(name) {
  const i = name.lastIndexOf('.');
  return i === -1 ? '' : name.slice(i + 1).toLowerCase();
}

// Zip girişlerini sırayla okur; açılmış boyut sınırını aşınca durur
async function readZipEntries(buffer, accept) {
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir && accept(n)).sort();
  const parts = [];
  let total = 0;
  for (const name of names.slice(0, MAX_ZIP_ENTRIES)) {
    const declared = zip.files[name]._data?.uncompressedSize ?? 0;
    if (total + declared > MAX_ZIP_TEXT_BYTES) break;
    const text = await zip.files[name].async('string');
    total += Buffer.byteLength(text);
    if (total > MAX_ZIP_TEXT_BYTES) break;
    parts.push(text);
  }
  return parts;
}

async function extractPdf(buffer) {
  // pdfjs ağır olduğu için yalnızca gerektiğinde yüklenir
  const { PDFParse } = require('pdf-parse');
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const { text } = await parser.getText();
    // pdf-parse sayfa sonlarına "-- 1 of 3 --" ekler
    return text.replace(/^-- \d+ of \d+ --$/gm, ' ');
  } finally {
    await parser.destroy();
  }
}

// Desteklenmeyen türde null döner
async function extractText(filePath, ext) {
  const buffer = await fs.promises.readFile(filePath);
  if (TEXT_EXTENSIONS.has(ext)) return buffer.toString('utf8');
  if (ext === 'pdf') return extractPdf(buffer);
  if (OFFICE_PARTS[ext]) {
    const parts = await readZipEntries(buffer, (n) => OFFICE_PARTS[ext].test(n));
    return parts.map(decodeXmlText).join('\n');
  }
  if (ext === 'zip') {
    // Kod ödevleri: arşivdeki metin/kod dosyaları birleştirilir
    const parts = await readZipEntries(
      buffer,
      (n) => TEXT_EXTENSIONS.has(extOf(n)) && !n.split('/').some((seg) => seg.startsWith('.') || seg === 'node_modules' || seg === '__MACOSX'),
    );
    return parts.join('\n');
  }
  return null;
}

// ---------- Karşılaştırma ----------

function tokenize(text) {
  return text
    .slice(0, MAX_TEXT_CHARS)
    .normalize('NFKC')
    .toLocaleLowerCase('tr-TR')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

// 32 bit FNV-1a: shingle'ları sayı olarak saklamak bellek ve hız kazandırır
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Her shingle'ın özeti, metindeki sırasıyla (ortak ifadeleri bulmak için sıra korunur)
function shingleHashes(words, k = SHINGLE_SIZE) {
  const hashes = [];
  for (let i = 0; i + k <= words.length; i += 1) hashes.push(fnv1a(words.slice(i, i + k).join(' ')));
  return hashes;
}

function buildProfile(text) {
  const words = tokenize(text);
  const hashes = shingleHashes(words);
  return { words, hashes, set: new Set(hashes) };
}

function compareProfiles(a, b) {
  const [small, large] = a.set.size <= b.set.size ? [a.set, b.set] : [b.set, a.set];
  let common = 0;
  for (const h of small) if (large.has(h)) common += 1;
  const union = a.set.size + b.set.size - common;
  return {
    similarity: union === 0 ? 0 : common / union,
    containment: small.size === 0 ? 0 : common / small.size,
  };
}

// a'nın metninde b ile ortak olan en uzun ardışık bölümler (en fazla MAX_SHARED_PHRASES)
function sharedPhrases(a, b) {
  const runs = [];
  let start = -1;
  for (let i = 0; i <= a.hashes.length; i += 1) {
    const shared = i < a.hashes.length && b.set.has(a.hashes[i]);
    if (shared && start === -1) start = i;
    if (!shared && start !== -1) {
      runs.push({ start, end: i - 1 + SHINGLE_SIZE }); // kelime aralığı [start, end)
      start = -1;
    }
  }
  return runs
    .sort((x, y) => (y.end - y.start) - (x.end - x.start) || x.start - y.start)
    .slice(0, MAX_SHARED_PHRASES)
    .map((r) => {
      const phrase = a.words.slice(r.start, r.end).join(' ');
      return phrase.length > MAX_PHRASE_CHARS ? `${phrase.slice(0, MAX_PHRASE_CHARS)}…` : phrase;
    });
}

function levelOf({ similarity, containment, exactCopy }) {
  if (exactCopy || similarity >= 0.5 || containment >= 0.8) return 'high';
  if (similarity >= 0.25 || containment >= 0.5) return 'medium';
  return 'low';
}

const round4 = (n) => Math.round(n * 10000) / 10000;

// entries: [{ key, checksum, text|null }]. text null ise yalnızca birebir kopya kontrol edilir.
// Döner: { pairs: [{ a, b, similarity, containment, exactCopy, level, sharedPhrases }], tooShort: Set<key> }
function compareAll(entries, { threshold = 0.2 } = {}) {
  const profiles = new Map();
  const tooShort = new Set();
  for (const e of entries) {
    if (e.text === null || e.text === undefined) continue;
    const p = buildProfile(e.text);
    if (p.words.length < MIN_WORDS) tooShort.add(e.key);
    else profiles.set(e.key, p);
  }

  const pairs = [];
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const a = entries[i];
      const b = entries[j];
      const exactCopy = Boolean(a.checksum) && a.checksum === b.checksum;
      const pa = profiles.get(a.key);
      const pb = profiles.get(b.key);
      if (!exactCopy && !(pa && pb)) continue;
      const scores = exactCopy ? { similarity: 1, containment: 1 } : compareProfiles(pa, pb);
      if (!exactCopy && Math.max(scores.similarity, scores.containment) < threshold) continue;
      pairs.push({
        a: a.key,
        b: b.key,
        similarity: round4(scores.similarity),
        containment: round4(scores.containment),
        exactCopy,
        level: levelOf({ ...scores, exactCopy }),
        sharedPhrases: pa && pb ? sharedPhrases(pa, pb) : [],
      });
    }
  }
  pairs.sort((x, y) => Number(y.exactCopy) - Number(x.exactCopy)
    || y.similarity - x.similarity || y.containment - x.containment);
  return { pairs, tooShort };
}

module.exports = {
  extractText,
  tokenize,
  buildProfile,
  compareProfiles,
  compareAll,
  levelOf,
  SHINGLE_SIZE,
  MIN_WORDS,
};
