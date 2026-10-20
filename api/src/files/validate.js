const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { matchesExtension, HEADER_BYTES, TEXT_EXTENSIONS } = require('./signatures');

function extensionOf(filename) {
  return path.extname(filename).slice(1).toLowerCase();
}

async function readHead(filePath, bytes) {
  const fh = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

// file: multer'ın diske yazdığı dosya ({ path, size, originalname })
// rules: ödev satırından gelen { allowedExtensions, maxFileSizeBytes }
// Boyut limiti yükleme sırasında multer'da uygulanır; burada içerik kontrol edilir.
async function validateFile(file, rules) {
  if (file.size === 0) throw new AppError(400, 'EMPTY_FILE', 'Dosya boş');

  const ext = extensionOf(file.originalname);
  const allowed = rules.allowedExtensions.map((e) => e.toLowerCase().replace(/^\./, ''));
  if (!allowed.includes(ext)) {
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE',
      `Bu ödev yalnızca şu türleri kabul ediyor: ${allowed.join(', ')}`);
  }

  const head = await readHead(file.path, TEXT_EXTENSIONS.has(ext) ? file.size : HEADER_BYTES);
  if (!matchesExtension(ext, head)) {
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Dosyanın içeriği uzantısıyla uyuşmuyor');
  }

  return { ext };
}

module.exports = { validateFile, extensionOf };
