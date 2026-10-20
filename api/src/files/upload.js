const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { AppError } = require('../errors');
const { validateFile } = require('./validate');

const MULTER_ERRORS = {
  LIMIT_FILE_SIZE: (rules) => new AppError(413, 'FILE_TOO_LARGE',
    `Dosya en fazla ${formatBytes(rules.maxFileSizeBytes)} olabilir`),
  LIMIT_FILE_COUNT: () => new AppError(400, 'TOO_MANY_FILES', 'Tek seferde bir dosya yüklenebilir'),
  LIMIT_UNEXPECTED_FILE: () => new AppError(400, 'UNEXPECTED_FIELD', 'Dosya "file" alanında gönderilmeli'),
};

function formatBytes(n) {
  if (n >= 1024 * 1024) return `${+(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${+(n / 1024).toFixed(1)} KB`;
  return `${n} bayt`;
}

async function removeQuietly(filePath) {
  if (filePath) await fs.promises.rm(filePath, { force: true }).catch(() => {});
}

// Tek dosyalık yükleme middleware'i.
// getRules(req): o isteğin ödev kurallarını döner ({ allowedExtensions, maxFileSizeBytes });
// kurallar kodda sabit değildir, ödev satırından okunur.
// Başarılı olursa req.file = { path, size, originalname, ext } — dosya tmpDir'de UUID adıyla durur;
// kalıcı yere taşımak ve veritabanına yazmak sonraki adımın (#12) işi.
function createUploader({ getRules, tmpDir = path.join(process.env.STORAGE_DIR || 'storage', 'tmp') }) {
  fs.mkdirSync(tmpDir, { recursive: true });

  const storage = multer.diskStorage({
    destination: tmpDir,
    filename: (req, file, cb) => cb(null, crypto.randomUUID()),
  });

  return async function upload(req, res, next) {
    let rules;
    try {
      rules = await getRules(req);
    } catch (err) {
      return next(err);
    }

    const handler = multer({
      storage,
      defParamCharset: 'utf8', // Türkçe dosya adları bozulmasın (varsayılan latin1)
      limits: { fileSize: rules.maxFileSizeBytes, files: 1 },
    }).single('file');

    handler(req, res, async (err) => {
      if (err) {
        // Limit aşılınca multer akışı keser ve yarım dosyayı siler; yine de garantiye al
        await removeQuietly(req.file?.path);
        const toAppError = err instanceof multer.MulterError && MULTER_ERRORS[err.code];
        return next(toAppError ? toAppError(rules) : err);
      }
      if (!req.file) return next(new AppError(400, 'FILE_REQUIRED', 'Dosya seçilmedi'));

      try {
        const { ext } = await validateFile(req.file, rules);
        req.file.ext = ext;
        next();
      } catch (validationErr) {
        await removeQuietly(req.file.path);
        next(validationErr);
      }
    });
  };
}

module.exports = { createUploader, formatBytes };
