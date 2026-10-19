const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { createUploader } = require('../src/files/upload');

const KB = 1024;
const RULES = { allowedExtensions: ['pdf', 'docx', 'zip', 'txt'], maxFileSizeBytes: 10 * KB };

const PDF = Buffer.from('%PDF-1.7\n');
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const EXE = Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1');

function fileOf(header, size) {
  return Buffer.concat([header, Buffer.alloc(Math.max(0, size - header.length), 0x20)]);
}

let tmpDir;
let app;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-test-'));
  app = express();
  app.post('/upload', createUploader({ getRules: async () => RULES, tmpDir }), (req, res) => {
    res.status(201).json({ ext: req.file.ext, size: req.file.size, originalname: req.file.originalname });
  });
  // errorHandler (#11) gelene kadar testte aynı biçimi üreten basit bir işleyici
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    res.status(err.status || 500).json({ error: { code: err.code, message: err.message } });
  });
});

afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

const tmpFiles = () => fs.readdirSync(tmpDir);
const upload = (buf, name) => request(app).post('/upload').attach('file', buf, name);

describe('kabul edilen dosyalar', () => {
  test('geçerli PDF', async () => {
    const res = await upload(fileOf(PDF, 2 * KB), 'odev.pdf');
    expect(res.status).toBe(201);
    expect(res.body.ext).toBe('pdf');
    expect(tmpFiles()).toHaveLength(1);
  });

  test('DOCX (zip imzası)', async () => {
    const res = await upload(fileOf(ZIP, KB), 'rapor.docx');
    expect(res.status).toBe(201);
  });

  test('büyük harfli uzantı', async () => {
    const res = await upload(fileOf(PDF, KB), 'ODEV.PDF');
    expect(res.status).toBe(201);
  });

  test('tam limit boyutundaki dosya', async () => {
    const res = await upload(fileOf(PDF, RULES.maxFileSizeBytes), 'odev.pdf');
    expect(res.status).toBe(201);
    expect(res.body.size).toBe(RULES.maxFileSizeBytes);
  });

  test('düz metin dosyası', async () => {
    const res = await upload(Buffer.from('Merhaba dünya\n'), 'notlar.txt');
    expect(res.status).toBe(201);
  });

  test('diske UUID adıyla yazılır, orijinal ad korunur', async () => {
    const res = await upload(fileOf(PDF, KB), 'Ödev 1 — Çözüm.pdf');
    expect(res.body.originalname).toBe('Ödev 1 — Çözüm.pdf');
    expect(tmpFiles()[0]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('reddedilen dosyalar', () => {
  test('izin verilmeyen uzantı → 415', async () => {
    const res = await upload(fileOf(PDF, KB), 'odev.exe');
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    expect(tmpFiles()).toHaveLength(0);
  });

  test('uzantısı .pdf yapılmış .exe → 415', async () => {
    const res = await upload(fileOf(EXE, 2 * KB), 'odev.pdf');
    expect(res.status).toBe(415);
    expect(res.body.error.message).toMatch(/uyuşmuyor/);
    expect(tmpFiles()).toHaveLength(0);
  });

  test('ikili içerikli .txt → 415', async () => {
    const res = await upload(fileOf(EXE, KB), 'notlar.txt');
    expect(res.status).toBe(415);
  });

  test('limitin 1 KB üstü → 413 ve yarım dosya diskte kalmaz', async () => {
    const res = await upload(fileOf(PDF, RULES.maxFileSizeBytes + KB), 'odev.pdf');
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
    expect(res.body.error.message).toBe('Dosya en fazla 10 KB olabilir');
    await new Promise((r) => setTimeout(r, 50));
    expect(tmpFiles()).toHaveLength(0);
  });

  test('0 baytlık dosya → 400', async () => {
    const res = await upload(Buffer.alloc(0), 'odev.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('EMPTY_FILE');
    expect(tmpFiles()).toHaveLength(0);
  });

  test('dosya gönderilmedi → 400', async () => {
    const res = await request(app).post('/upload').field('not', 'dosya yok');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('FILE_REQUIRED');
  });

  test('iki dosya → 400', async () => {
    const res = await request(app).post('/upload')
      .attach('file', fileOf(PDF, KB), 'a.pdf')
      .attach('file', fileOf(PDF, KB), 'b.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOO_MANY_FILES');
  });
});
