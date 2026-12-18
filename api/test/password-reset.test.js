const request = require('supertest');
const bcrypt = require('bcrypt');
const app = require('../src/app');
const { pool } = require('../src/db');
const { outbox, clearOutbox } = require('../src/mail/mailer');
const { hashResetToken } = require('../src/routes/auth');

const DOMAIN = '@reset-test.local';
const OLD_PASSWORD = 'eskiSifre123';
const NEW_PASSWORD = 'yeniSifre456';

async function cleanup() {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%${DOMAIN}`]);
}

async function createUser(name, { isActive = true } = {}) {
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, full_name, password_hash, role, is_active)
     VALUES ($1, $2, $3, 'student', $4) RETURNING *`,
    [`${name}${DOMAIN}`, `${name} Test`, await bcrypt.hash(OLD_PASSWORD, 4), isActive],
  );
  return row;
}

const forgot = (email) => request(app).post('/api/auth/forgot-password').send({ email });
const reset = (token, password = NEW_PASSWORD) => request(app).post('/api/auth/reset-password').send({ token, password });
const login = (email, password) => request(app).post('/api/auth/login').send({ email, password });

// E-postadaki bağlantıdan token'ı çıkarır
function tokenFromMail(mail) {
  const m = /reset-password\?token=([A-Za-z0-9_-]+)/.exec(mail.text);
  return m && decodeURIComponent(m[1]);
}

const tokens = async (userId) => (await pool.query(
  'SELECT * FROM password_reset_tokens WHERE user_id = $1 ORDER BY id', [userId])).rows;

let ali;

beforeEach(async () => {
  await cleanup();
  clearOutbox();
  ali = await createUser('ali');
});

afterAll(async () => {
  await cleanup();
  await pool.end();
});

describe('POST /api/auth/forgot-password', () => {
  test('kayıtlı hesaba tek bir sıfırlama e-postası gider, token yalnızca özetiyle saklanır', async () => {
    const res = await forgot(`  ALI${DOMAIN} `);
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/kayıtlı bir hesap varsa/);

    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe(`ali${DOMAIN}`);
    expect(outbox[0].subject).toBe('Şifre sıfırlama isteği');
    expect(outbox[0].html).toContain('Şifremi sıfırla');
    const token = tokenFromMail(outbox[0]);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const [row] = await tokens(ali.id);
    expect(row.token_hash).toBe(hashResetToken(token));
    expect(row.token_hash).not.toContain(token);
    const ttlMs = row.expires_at - row.created_at;
    expect(ttlMs).toBe(30 * 60 * 1000);
  });

  test('kayıtlı olmayan e-posta için de aynı yanıt döner ama e-posta gitmez', async () => {
    const known = await forgot(`ali${DOMAIN}`);
    clearOutbox();
    const unknown = await forgot(`yok${DOMAIN}`);
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
    expect(outbox).toHaveLength(0);
  });

  test('pasif hesaba sıfırlama bağlantısı gönderilmez', async () => {
    const pasif = await createUser('pasif', { isActive: false });
    expect((await forgot(pasif.email)).status).toBe(200);
    expect(outbox).toHaveLength(0);
    expect(await tokens(pasif.id)).toHaveLength(0);
  });

  test('aynı hesaba kısa sürede ikinci e-posta gönderilmez', async () => {
    await forgot(ali.email);
    await forgot(ali.email);
    expect(outbox).toHaveLength(1);
    expect(await tokens(ali.id)).toHaveLength(1);
  });

  test('yeni bağlantı istenince önceki bağlantı geçersiz olur', async () => {
    await forgot(ali.email);
    const first = tokenFromMail(outbox[0]);
    // bekleme süresini atlamak için ilk isteği geçmişe taşı
    await pool.query("UPDATE password_reset_tokens SET created_at = created_at - interval '5 minutes', expires_at = expires_at - interval '5 minutes' WHERE user_id = $1", [ali.id]);
    await forgot(ali.email);
    expect(outbox).toHaveLength(2);
    const second = tokenFromMail(outbox[1]);

    expect((await reset(first)).body.error.code).toBe('INVALID_RESET_TOKEN');
    expect((await reset(second)).status).toBe(200);
  });

  test('geçersiz e-posta 400 VALIDATION_ERROR döner', async () => {
    const res = await forgot('e-posta-degil');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /api/auth/reset-password', () => {
  async function requestToken() {
    await forgot(ali.email);
    return tokenFromMail(outbox[outbox.length - 1]);
  }

  test('geçerli token ile şifre değişir; yeni şifreyle giriş olur, eskisiyle olmaz', async () => {
    const token = await requestToken();
    const res = await reset(token);
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/güncellendi/);

    expect((await login(ali.email, OLD_PASSWORD)).status).toBe(401);
    expect((await login(ali.email, NEW_PASSWORD)).status).toBe(200);
  });

  test('token yalnızca bir kez kullanılabilir', async () => {
    const token = await requestToken();
    expect((await reset(token)).status).toBe(200);
    const again = await reset(token, 'baskaSifre789');
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('INVALID_RESET_TOKEN');
    expect((await login(ali.email, NEW_PASSWORD)).status).toBe(200);
  });

  test('aynı token ile eşzamanlı iki istekten yalnızca biri başarılı olur', async () => {
    const token = await requestToken();
    const results = await Promise.all([reset(token, 'birinciSifre1'), reset(token, 'ikinciSifre22')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  test('süresi dolmuş token reddedilir', async () => {
    const token = await requestToken();
    await pool.query(
      "UPDATE password_reset_tokens SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' WHERE user_id = $1",
      [ali.id],
    );
    const res = await reset(token);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RESET_TOKEN');
    expect((await login(ali.email, OLD_PASSWORD)).status).toBe(200);
  });

  test('uydurma token reddedilir', async () => {
    const res = await reset('uydurma-token');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  test('bağlantı alındıktan sonra pasifleştirilen hesabın şifresi değiştirilemez', async () => {
    const token = await requestToken();
    await pool.query('UPDATE users SET is_active = FALSE WHERE id = $1', [ali.id]);
    expect((await reset(token)).body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  test('kısa şifre 400 VALIDATION_ERROR döner ve token harcanmaz', async () => {
    const token = await requestToken();
    const res = await reset(token, 'kisa');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect((await reset(token)).status).toBe(200);
  });

  test('şifre değişince önceden açılmış oturumlar kapanır', async () => {
    const { body: { token: oldSession } } = await login(ali.email, OLD_PASSWORD);
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${oldSession}`)).status).toBe(200);

    // eski oturum en az bir saniye önce açılmış olsun (JWT iat saniye hassasiyetinde)
    await pool.query("UPDATE users SET password_changed_at = now() + interval '2 seconds' WHERE id = $1", [ali.id]);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${oldSession}`);
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('UNAUTHORIZED');
  });

  test('sıfırlamadan sonra alınan yeni oturum çalışır', async () => {
    const token = await requestToken();
    await reset(token);
    const { body } = await login(ali.email, NEW_PASSWORD);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${body.token}`);
    expect(me.status).toBe(200);
  });
});
