const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

// storage/ web kökünün dışındadır; Nginx bu klasörü sunmaz, dosyalar yalnızca
// yetki kontrolü yapan indirme uçlarından (#19) akıtılır.
//   storage/tmp/<uuid>          multer'ın yazdığı, henüz doğrulanmış/kaydedilmemiş dosya
//   storage/submissions/<uuid>  öğrenci teslimleri (submission_files)
//   storage/assignments/<uuid>  eğitmenin yönerge dosyaları (assignment_files)
//   storage/materials/<uuid>    ders materyali dosyaları (material_files)
const KINDS = ['submissions', 'assignments', 'materials'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function sha256Of(filePath) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest('hex');
}

async function moveFile(from, to) {
  try {
    await fs.promises.rename(from, to);
  } catch (err) {
    // tmp ile hedef farklı disklerdeyse (ör. ayrı volume) rename çalışmaz
    if (err.code !== 'EXDEV') throw err;
    await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
    await fs.promises.rm(from, { force: true });
  }
}

function createFileStore({ root = process.env.STORAGE_DIR || 'storage' } = {}) {
  for (const kind of KINDS) fs.mkdirSync(path.join(root, kind), { recursive: true });

  // Diskteki yol yalnızca UUID addan üretilir; kullanıcıdan gelen ad hiç kullanılmadığı
  // için "../" içeren adlar etkisizdir.
  function pathOf(kind, storedName) {
    if (!KINDS.includes(kind)) throw new Error(`Bilinmeyen dosya türü: ${kind}`);
    if (!UUID_RE.test(storedName)) throw new Error(`Geçersiz dosya adı: ${storedName}`);
    return path.join(root, kind, storedName);
  }

  // file: createUploader'ın req.file'ı (tmp'de UUID adıyla duran, doğrulanmış dosya).
  // Dosyayı kalıcı klasöre taşır ve dosya tablosuna yazılacak bilgileri döner.
  // Veritabanı yazımı başarısız olursa çağıran remove() ile dosyayı silmelidir.
  async function save(kind, file) {
    const storedName = path.basename(file.path);
    try {
      const target = pathOf(kind, storedName);
      const checksum = await sha256Of(file.path);
      await moveFile(file.path, target);
      return {
        storedName,
        originalName: file.originalname,
        ext: file.ext,
        sizeBytes: file.size,
        checksum,
      };
    } catch (err) {
      await fs.promises.rm(file.path, { force: true }).catch(() => {});
      throw err;
    }
  }

  async function remove(kind, storedName) {
    await fs.promises.rm(pathOf(kind, storedName), { force: true });
  }

  // Kayıtlı bir dosyanın yeni UUID adla bağımsız kopyasını oluşturur (ödevi kopyalama).
  // Kopya ayrı bir dosyadır; kaynağın silinmesi kopyayı etkilemez. Döner: yeni stored_name.
  async function copy(kind, storedName) {
    const newName = crypto.randomUUID();
    await fs.promises.copyFile(pathOf(kind, storedName), pathOf(kind, newName), fs.constants.COPYFILE_EXCL);
    return newName;
  }

  return { save, remove, copy, pathOf };
}

module.exports = { createFileStore, sha256Of, KINDS };
