// docs/is-bolumu.pdf §3.5'teki 10 senaryo. Numara PDF'teki tabloyla aynı.
// Henüz yazılmamış uçlara bağlı olanlar test.fixme: neyi beklediği yanında yazılı.
// O uç gelince fixme kaldırılıp gövde yazılır; liste raporda "skipped" olarak görünür.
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

// Ödev açma (#16), teslim yükleme (#18 ← #17), not (#22) ve ortalama (#23) uçlarını bekleyenler
test.fixme('1 — eğitmen ödev açar → öğrenci geçerli PDF yükler → eğitmen 80 verir → karnede ortalama 80 [#16, #18, #22, #23]', async () => {});
test.fixme('2 — izinsiz uzantı (.txt) → 415 ve anlaşılır mesaj [#16, #18]', async () => {});
test.fixme('3 — uzantısı .pdf yapılmış .exe → 415, içerik uyuşmuyor [#16, #18]', async () => {});
test.fixme('4 — limitin 1 KB üstündeki dosya → 413, diskte yarım dosya kalmaz [#16, #18]', async () => {});
test.fixme('5 — 0 baytlık dosya → 400 EMPTY_FILE [#16, #18]', async () => {});
test.fixme('6 — süresi dolmuş ödeve yükleme → 403 DEADLINE_PASSED [#16, #17, #18]', async () => {});
test.fixme("7 — öğrenci B, öğrenci A'nın dosya id'siyle indirme dener → 403 [#16, #18, #19]", async () => {});
test.fixme('9 — not 60 → 90 güncellenir, karnedeki ortalama aynı yenilemede değişir [#22, #23]', async () => {});
