// docs/is-bolumu.pdf §3.5'teki senaryolar 8 ve 10, ayrıca Nginx davranışı. Numara PDF'teki
// tabloyla aynı. Teslim, not ve ortalama senaryoları (1–7, 9) submissions.api.spec.js'te.
const { test, expect } = require('@playwright/test');
const { ACCOUNTS, PASSWORD, login } = require('./helpers');

test.describe('10 — boş makinede kurulum: seed hesaplarıyla giriş', () => {
  test('sağlık kontrolü Nginx üzerinden veritabanına ulaşıyor', async ({ request }) => {
    const res = await request.get('/health');
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', db: 'ok' });
  });

  for (const [who, email] of Object.entries(ACCOUNTS)) {
    test(`${who} (${email}) giriş yapar ve /me kendini döner`, async ({ request }) => {
      const { token, user, headers } = await login(request, who);
      expect(token).toBeTruthy();
      expect(user.email).toBe(email);

      const me = await request.get('/api/auth/me', { headers });
      expect(me.status()).toBe(200);
      expect((await me.json()).user.email).toBe(email);
    });
  }

  test('yanlış şifre 401 INVALID_CREDENTIALS', async ({ request }) => {
    const res = await request.post('/api/auth/login', { data: { email: ACCOUNTS.studentA, password: `${PASSWORD}x` } });
    expect(res.status()).toBe(401);
    expect((await res.json()).error.code).toBe('INVALID_CREDENTIALS');
  });

  test('öğrenci seed derslerini görür', async ({ request }) => {
    const { headers } = await login(request, 'studentA');
    const res = await request.get('/api/courses', { headers });
    expect(res.status()).toBe(200);
    const body = await res.json();
    const codes = (body.items || body.courses || body).map((c) => c.code).sort();
    expect(codes).toEqual(['CEN304', 'CEN317']);
  });
});

test.describe('8 — storage doğrudan sunulmuyor', () => {
  for (const url of [
    '/storage/submissions/0b6c2b8e-6a4f-4a8e-9d55-2f8f3e1b7c1a',
    '/storage/assignments/',
    '/storage',
    '/STORAGE/submissions/x',
    '/api/storage/submissions/x',
  ]) {
    test(`${url} → 404`, async ({ request }) => {
      const res = await request.get(url);
      expect(res.status()).toBe(404);
    });
  }

  test('gizli dosyalar (.env, .git) → 404', async ({ request }) => {
    expect((await request.get('/.env')).status()).toBe(404);
    expect((await request.get('/.git/config')).status()).toBe(404);
  });
});

test.describe('Nginx', () => {
  test('güvenlik başlıkları', async ({ request }) => {
    const res = await request.get('/');
    expect(res.status()).toBe(200);
    const h = res.headers();
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  test('gövde limiti aşılınca API biçiminde 413', async ({ request }) => {
    const { headers } = await login(request, 'instructor');
    const res = await request.post('/api/assignments/1/files', {
      headers,
      multipart: { file: { name: 'buyuk.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(52 * 1024 * 1024) } },
    });
    expect(res.status()).toBe(413);
    expect((await res.json()).error.code).toBe('FILE_TOO_LARGE');
  });
});
