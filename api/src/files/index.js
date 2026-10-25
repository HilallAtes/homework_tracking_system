const path = require('path');
const { createUploader } = require('./upload');
const { createFileStore } = require('./storage');
const { SUPPORTED_EXTENSIONS } = require('./signatures');

// Uygulamanın tek dosya deposu. İlk kullanımda oluşturulur; böylece STORAGE_DIR testlerde
// require'dan sonra da ayarlanabilir ve dosyayla ilgisi olmayan testler klasör açmaz.
let store;
function getFileStore() {
  store ??= createFileStore({ root: process.env.STORAGE_DIR || 'storage' });
  return store;
}

function storageTmpDir() {
  return path.join(process.env.STORAGE_DIR || 'storage', 'tmp');
}

// createUploader'ı ilk istekte kurar (tmp klasörü o an açılır)
function lazyUploader(getRules) {
  let upload;
  return (req, res, next) => {
    upload ??= createUploader({ getRules, tmpDir: storageTmpDir() });
    return upload(req, res, next);
  };
}

// Eğitmenin yönerge dosyaları ödevin teslim kurallarına bağlı değildir:
// imzası doğrulanabilen her tür, en fazla 20 MB.
const INSTRUCTION_FILE_RULES = Object.freeze({
  allowedExtensions: SUPPORTED_EXTENSIONS,
  maxFileSizeBytes: 20 * 1024 * 1024,
});

// API'nin dışarı verdiği dosya nesnesi (docs/api.md: SubmissionFile)
function formatFile(row) {
  return { id: row.id, originalName: row.original_name, sizeBytes: row.size_bytes };
}

module.exports = { getFileStore, lazyUploader, INSTRUCTION_FILE_RULES, formatFile };
