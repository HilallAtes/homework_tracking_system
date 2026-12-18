const nodemailer = require('nodemailer');

// Ortak e-posta gönderici (şifre sıfırlama + teslim hatırlatması).
//
// Taşıyıcı ortam değişkenlerinden seçilir:
//   SMTP_HOST tanımlıysa      → gerçek SMTP (SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS)
//   NODE_ENV=test             → bellek içi kutu (testler outbox'a bakar, dışarı hiçbir şey gitmez)
//   hiçbiri                   → log: e-posta gönderilmez, alıcı/konu/metin sunucu loguna yazılır.
//                               Geliştirmede şifre sıfırlama bağlantısı buradan kopyalanabilir.
// MAIL_TRANSPORT=log|memory|smtp ile seçim elle de zorlanabilir.

const outbox = [];
let transport = null;
let transportKind = null;

function resolveKind() {
  const forced = (process.env.MAIL_TRANSPORT || '').toLowerCase();
  if (['log', 'memory', 'smtp'].includes(forced)) return forced;
  if (process.env.SMTP_HOST) return 'smtp';
  if (process.env.NODE_ENV === 'test') return 'memory';
  return 'log';
}

function getTransport() {
  const kind = resolveKind();
  if (transport && transportKind === kind) return { kind, transport };

  transportKind = kind;
  if (kind === 'smtp') {
    const port = Number(process.env.SMTP_PORT) || 587;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      // 465 → doğrudan TLS; 587 → STARTTLS (nodemailer kendisi yükseltir)
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  } else {
    transport = null;
  }
  return { kind, transport };
}

function fromAddress() {
  return process.env.MAIL_FROM || 'Ödev Takip Sistemi <no-reply@odev-takip.local>';
}

// Asla hata fırlatmaz: e-posta gönderilemezse çağıran işlem (şifre sıfırlama isteği,
// saatlik hatırlatma) etkilenmez, hata yalnızca loglanır. Döner: gönderildiyse true.
async function sendMail({ to, subject, text, html }) {
  const message = { from: fromAddress(), to, subject, text, html };
  try {
    const { kind, transport: t } = getTransport();
    if (kind === 'memory') {
      outbox.push(message);
      return true;
    }
    if (kind === 'log') {
      console.log(`[mail] (gönderilmedi, SMTP_HOST tanımlı değil) Kime: ${to} | Konu: ${subject}\n${text}`);
      return true;
    }
    await t.sendMail(message);
    return true;
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error(`[mail] ${to} adresine gönderilemedi:`, err.message);
    return false;
  }
}

// Testler için
function clearOutbox() {
  outbox.length = 0;
}

module.exports = { sendMail, outbox, clearOutbox, resolveKind };
