// iCalendar (RFC 5545) üretimi. Bağımlılık yok; yalnızca takvim uçlarının ihtiyaç duyduğu kadarı.
// Satırlar CRLF ile biter, 75 baytı aşan satırlar katlanır (devam satırı tek boşlukla başlar),
// TEXT değerlerinde \ ; , ve satır sonları kaçışlanır. Zamanlar UTC ("Z") yazılır.

const CRLF = '\r\n';
const MAX_LINE_OCTETS = 75;

// TEXT değeri kaçışı (RFC 5545 §3.3.11)
function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

// Satır katlama (RFC 5545 §3.1): 75 bayt sınırı UTF-8 baytı üzerinden sayılır, çok baytlı
// karakterler bölünmez. Devam satırlarındaki baştaki boşluk da sınıra dahildir.
function foldLine(line) {
  if (Buffer.byteLength(line, 'utf8') <= MAX_LINE_OCTETS) return line;
  const parts = [];
  let current = '';
  let currentBytes = 0;
  let limit = MAX_LINE_OCTETS;
  for (const ch of line) {
    const bytes = Buffer.byteLength(ch, 'utf8');
    if (currentBytes + bytes > limit) {
      parts.push(current);
      current = '';
      currentBytes = 0;
      limit = MAX_LINE_OCTETS - 1; // devam satırı " " ile başlar
    }
    current += ch;
    currentBytes += bytes;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

// Date → 20261102T205900Z
function formatDateTime(date) {
  return new Date(date).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

// events: [{ uid, start (Date), summary, description?, url?, lastModified?, status?, categories? }]
// options: { name, prodId?, now? }
function buildCalendar(events, { name, prodId = '-//Odev Takip Sistemi//Takvim//TR', now = new Date() } = {}) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${prodId}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  if (name) lines.push(`X-WR-CALNAME:${escapeText(name)}`);
  lines.push(
    'X-WR-TIMEZONE:Europe/Istanbul',
    // Abonelik istemcilerine (Google/Outlook/Apple) saatlik yenileme önerisi
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  );

  const stamp = formatDateTime(now);
  for (const ev of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.uid}`);
    lines.push(`DTSTAMP:${stamp}`);
    // DTEND/DURATION yok: teslim tarihi bir an olarak gösterilir (RFC 5545 §3.6.1)
    lines.push(`DTSTART:${formatDateTime(ev.start)}`);
    lines.push(`SUMMARY:${escapeText(ev.summary)}`);
    if (ev.description) lines.push(`DESCRIPTION:${escapeText(ev.description)}`);
    if (ev.url) lines.push(`URL:${ev.url}`);
    if (ev.categories) lines.push(`CATEGORIES:${escapeText(ev.categories)}`);
    if (ev.status) lines.push(`STATUS:${ev.status}`);
    if (ev.lastModified) lines.push(`LAST-MODIFIED:${formatDateTime(ev.lastModified)}`);
    lines.push('TRANSP:TRANSPARENT');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}

module.exports = { buildCalendar, escapeText, foldLine, formatDateTime };
