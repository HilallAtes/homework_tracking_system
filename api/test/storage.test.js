const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const { createUploader } = require('../src/files/upload');
const { createFileStore, sha256Of } = require('../src/files/storage');

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x20)]);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

let root;
let store;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-test-'));
  store = createFileStore({ root });
});

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const ls = (dir) => fs.readdirSync(path.join(root, dir));

// Yükleme hattının tmp'ye bıraktığı dosyanın aynısı
function tmpFile(content, originalname = 'odev.pdf') {
  fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });
  const filePath = path.join(root, 'tmp', crypto.randomUUID());
  fs.writeFileSync(filePath, content);
  return { path: filePath, size: content.length, originalname, ext: 'pdf' };
}

describe('save', () => {
  test('klasörler oluşturulur', () => {
    expect(ls('.').sort()).toEqual(['assignments', 'materials', 'submissions']);
  });

  test('dosya submissions/<uuid> adına taşınır, tmp boşalır', async () => {
    const file = tmpFile(PDF);
    const saved = await store.save('submissions', file);

    expect(saved.storedName).toBe(path.basename(file.path));
    expect(ls('submissions')).toEqual([saved.storedName]);
    expect(ls('tmp')).toHaveLength(0);
    expect(fs.readFileSync(store.pathOf('submissions', saved.storedName))).toEqual(PDF);
  });

  test('SHA-256 checksum ve dosya bilgileri döner', async () => {
    const saved = await store.save('submissions', tmpFile(PDF, 'Ödev 1 — Çözüm.pdf'));
    expect(saved).toEqual({
      storedName: expect.stringMatching(/^[0-9a-f-]{36}$/),
      originalName: 'Ödev 1 — Çözüm.pdf',
      ext: 'pdf',
      sizeBytes: PDF.length,
      checksum: sha256(PDF),
    });
  });

  test('yönerge dosyaları assignments/ altına gider', async () => {
    const saved = await store.save('assignments', tmpFile(PDF));
    expect(ls('assignments')).toEqual([saved.storedName]);
    expect(ls('submissions')).toHaveLength(0);
  });

  test('bilinmeyen tür reddedilir ve tmp dosyası silinir', async () => {
    const file = tmpFile(PDF);
    await expect(store.save('../etc', file)).rejects.toThrow(/Bilinmeyen/);
    expect(ls('tmp')).toHaveLength(0);
  });
});

describe('remove', () => {
  test('kayıtlı dosyayı siler (transaction geri alınınca)', async () => {
    const saved = await store.save('submissions', tmpFile(PDF));
    await store.remove('submissions', saved.storedName);
    expect(ls('submissions')).toHaveLength(0);
  });

  test('olmayan dosyada hata vermez', async () => {
    await expect(store.remove('submissions', crypto.randomUUID())).resolves.toBeUndefined();
  });
});

describe('pathOf', () => {
  test.each(['../../etc/passwd', 'odev.pdf', '', 'abc/../../x'])('UUID olmayan ad reddedilir: %p', (name) => {
    expect(() => store.pathOf('submissions', name)).toThrow(/Geçersiz/);
  });
});

test('sha256Of büyük dosyayı akışla hesaplar', async () => {
  const big = crypto.randomBytes(3 * 1024 * 1024);
  const file = tmpFile(big);
  expect(await sha256Of(file.path)).toBe(sha256(big));
});

test('yükleme hattı + depo: yüklenen dosya kalıcı klasörde, orijinal ad yalnızca yanıtta', async () => {
  const app = express();
  const rules = { allowedExtensions: ['pdf'], maxFileSizeBytes: 10 * 1024 };
  app.post('/upload', createUploader({ getRules: async () => rules, tmpDir: path.join(root, 'tmp') }),
    async (req, res) => res.status(201).json(await store.save('submissions', req.file)));

  const res = await request(app).post('/upload').attach('file', PDF, '../../odev.pdf');
  expect(res.status).toBe(201);
  expect(res.body.checksum).toBe(sha256(PDF));
  expect(ls('submissions')).toEqual([res.body.storedName]);
  expect(ls('tmp')).toHaveLength(0);
});
