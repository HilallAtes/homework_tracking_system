const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { z } = require('zod');
const { pool } = require('../db');
const { AppError } = require('../errors');
const { authenticate, validate, formatUser, signToken } = require('../middleware');
const { sendMail } = require('../mail/mailer');
const { passwordResetEmail } = require('../mail/templates');

const router = express.Router();

const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS) || 10;

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email('Geçerli bir e-posta adresi girin'),
  password: z.string().min(8, 'Şifre en az 8 karakter olmalı'),
  fullName: z.string().trim().min(1, 'Ad soyad boş olamaz').max(100, 'Ad soyad en fazla 100 karakter olabilir'),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Geçerli bir e-posta adresi girin'),
  password: z.string().min(1, 'Şifre zorunludur'),
});

router.post('/register', validate({ body: registerSchema }), async (req, res) => {
  const { email, password, fullName } = req.body;
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  let row;
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, full_name, password_hash, role)
       VALUES ($1, $2, $3, 'student')
       RETURNING id, email, full_name, role, is_active, created_at`,
      [email, fullName, passwordHash],
    );
    row = rows[0];
  } catch (err) {
    if (err && err.code === '23505') {
      throw new AppError(409, 'EMAIL_TAKEN', 'Bu e-posta adresiyle kayıtlı bir hesap zaten var');
    }
    throw err;
  }

  const user = formatUser(row);
  const { token, expiresAt } = signToken(user);
  res.status(201).json({ token, expiresAt, user });
});

router.post('/login', validate({ body: loginSchema }), async (req, res) => {
  const { email, password } = req.body;

  const { rows } = await pool.query(
    `SELECT id, email, full_name, password_hash, role, is_active, created_at
     FROM users
     WHERE email = $1`,
    [email],
  );

  const row = rows[0];
  if (!row) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'E-posta veya şifre hatalı');
  }

  const isPasswordValid = await bcrypt.compare(password, row.password_hash);
  if (!isPasswordValid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'E-posta veya şifre hatalı');
  }

  if (!row.is_active) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'Hesabınız pasifleştirilmiş');
  }

  const user = formatUser(row);
  const { token, expiresAt } = signToken(user);
  res.status(200).json({ token, expiresAt, user });
});

// ---------- Şifremi unuttum ----------

// Sıfırlama bağlantısının geçerlilik süresi (dakika)
const RESET_TOKEN_TTL_MINUTES = Number(process.env.RESET_TOKEN_TTL_MINUTES) || 30;
// Aynı hesaba bu kadar saniye içinde ikinci bir e-posta gönderilmez (e-posta bombardımanını önler)
const RESET_REQUEST_COOLDOWN_SECONDS = Number(process.env.RESET_REQUEST_COOLDOWN_SECONDS) || 60;

const FORGOT_RESPONSE = {
  message: 'Bu e-posta adresiyle kayıtlı bir hesap varsa şifre sıfırlama bağlantısı gönderildi.',
};

const hashResetToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const forgotSchema = z.object({
  email: z.string().trim().toLowerCase().email('Geçerli bir e-posta adresi girin'),
});

const resetSchema = z.object({
  token: z.string().trim().min(1, 'Sıfırlama bağlantısı eksik').max(200, 'Sıfırlama bağlantısı geçersiz'),
  password: z.string().min(8, 'Şifre en az 8 karakter olmalı'),
});

// Yanıt, hesap olsa da olmasa da aynıdır; böylece bu uçla hangi e-postaların kayıtlı
// olduğu öğrenilemez. Pasif hesaplara bağlantı gönderilmez.
router.post('/forgot-password', validate({ body: forgotSchema }), async (req, res) => {
  const { rows: [user] } = await pool.query(
    `SELECT u.id, u.email, u.full_name,
            EXISTS (
              SELECT 1 FROM password_reset_tokens t
              WHERE t.user_id = u.id AND t.created_at > now() - make_interval(secs => $2)
            ) AS recently_requested
     FROM users u
     WHERE u.email = $1 AND u.is_active`,
    [req.body.email, RESET_REQUEST_COOLDOWN_SECONDS],
  );

  if (user && !user.recently_requested) {
    const token = crypto.randomBytes(32).toString('base64url');
    // Yeni bağlantı öncekileri geçersiz kılar; süresi geçmiş eski satırlar da temizlenir.
    await pool.query(
      `UPDATE password_reset_tokens SET used_at = now()
       WHERE user_id = $1 AND used_at IS NULL`,
      [user.id],
    );
    await pool.query(
      "DELETE FROM password_reset_tokens WHERE user_id = $1 AND expires_at < now() - interval '1 day'",
      [user.id],
    );
    await pool.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, now() + make_interval(mins => $3))`,
      [user.id, hashResetToken(token), RESET_TOKEN_TTL_MINUTES],
    );
    const mail = passwordResetEmail({ fullName: user.full_name, token, ttlMinutes: RESET_TOKEN_TTL_MINUTES });
    // Beklenmez: SMTP'nin yavaşlığı yanıt süresinden hesabın var olup olmadığını belli etmesin.
    // sendMail hata fırlatmaz, sorun olursa yalnızca loglar.
    sendMail({ to: user.email, subject: mail.subject, text: mail.text, html: mail.html });
  }

  res.status(200).json(FORGOT_RESPONSE);
});

router.post('/reset-password', validate({ body: resetSchema }), async (req, res) => {
  const { token, password } = req.body;
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Tek kullanımlık: token'ı kullanıldı olarak işaretleyen UPDATE aynı anda gelen ikinci
    // isteği satır kilidinde bekletir; o istek used_at dolu bulduğu için hiçbir satır alamaz.
    const { rows: [used] } = await client.query(
      `UPDATE password_reset_tokens t SET used_at = now()
       FROM users u
       WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now()
         AND u.id = t.user_id AND u.is_active
       RETURNING t.user_id`,
      [hashResetToken(token)],
    );
    if (!used) {
      throw new AppError(400, 'INVALID_RESET_TOKEN', 'Şifre sıfırlama bağlantısı geçersiz veya süresi dolmuş. Lütfen yeni bir bağlantı isteyin.');
    }

    await client.query(
      'UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1',
      [used.user_id, passwordHash],
    );
    // Aynı kullanıcının bekleyen diğer bağlantıları da kapanır
    await client.query(
      'UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL',
      [used.user_id],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  res.status(200).json({ message: 'Şifreniz güncellendi. Yeni şifrenizle giriş yapabilirsiniz.' });
});

router.get('/me', authenticate, (req, res) => {
  res.status(200).json({ user: req.user });
});

module.exports = router;
module.exports.hashResetToken = hashResetToken;
module.exports.RESET_TOKEN_TTL_MINUTES = RESET_TOKEN_TTL_MINUTES;
