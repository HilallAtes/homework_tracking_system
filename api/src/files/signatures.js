// Dosyanın gerçek türü ilk baytlarındaki imzadan anlaşılır; uzantı kullanıcının
// elindedir ve değiştirilebilir (virus.exe -> odev.pdf).
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // docx/xlsx/pptx de aslında zip arşividir
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // eski Office (doc/xls/ppt)

const SIGNATURES = {
  pdf: [[0x25, 0x50, 0x44, 0x46, 0x2d]], // %PDF-
  zip: [ZIP],
  docx: [ZIP],
  xlsx: [ZIP],
  pptx: [ZIP],
  doc: [OLE],
  xls: [OLE],
  ppt: [OLE],
  png: [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  jpg: [[0xff, 0xd8, 0xff]],
  jpeg: [[0xff, 0xd8, 0xff]],
  rar: [[0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]],
  '7z': [[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]],
};

// İmzası olmayan metin türleri: NUL baytı içermeyen geçerli UTF-8 olmalı
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'csv', 'py', 'js', 'java', 'c', 'cpp', 'sql']);

const HEADER_BYTES = 16;

function startsWith(buf, sig) {
  return buf.length >= sig.length && sig.every((b, i) => buf[i] === b);
}

function isPlainText(buf) {
  if (buf.includes(0x00)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

// head: dosyanın baş kısmı (metin türleri için tamamı)
function matchesExtension(ext, head) {
  if (TEXT_EXTENSIONS.has(ext)) return isPlainText(head);
  const sigs = SIGNATURES[ext];
  return Boolean(sigs) && sigs.some((sig) => startsWith(head, sig));
}

const SUPPORTED_EXTENSIONS = [...Object.keys(SIGNATURES), ...TEXT_EXTENSIONS];

module.exports = { matchesExtension, SUPPORTED_EXTENSIONS, HEADER_BYTES, TEXT_EXTENSIONS };
