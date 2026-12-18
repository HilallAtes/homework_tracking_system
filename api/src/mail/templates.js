// E-posta içerikleri. Her şablon { subject, text, html } döner; html yalnızca text'in biçimli hâlidir.

function appUrl() {
  return (process.env.APP_URL || 'http://localhost:8080').replace(/\/+$/, '');
}

const escapeHtml = (s) => String(s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

function formatDate(date) {
  return new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: process.env.MAIL_TIMEZONE || 'Europe/Istanbul',
  }).format(new Date(date));
}

function layout(bodyHtml) {
  return `<!DOCTYPE html><html lang="tr"><body style="font-family:Arial,sans-serif;color:#1e293b;line-height:1.5">
<div style="max-width:520px;margin:0 auto;padding:24px">
<h2 style="color:#4f46e5;margin-top:0">Ödev Takip Sistemi</h2>
${bodyHtml}
<p style="color:#64748b;font-size:12px;margin-top:32px">Bu e-posta otomatik gönderilmiştir, lütfen yanıtlamayın.</p>
</div></body></html>`;
}

function button(href, label) {
  return `<p><a href="${escapeHtml(href)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${escapeHtml(label)}</a></p>`;
}

function passwordResetEmail({ fullName, token, ttlMinutes }) {
  const link = `${appUrl()}/reset-password?token=${encodeURIComponent(token)}`;
  const subject = 'Şifre sıfırlama isteği';
  const text = [
    `Merhaba ${fullName},`,
    '',
    'Hesabınız için şifre sıfırlama isteği aldık. Yeni şifrenizi belirlemek için aşağıdaki bağlantıyı açın:',
    link,
    '',
    `Bağlantı ${ttlMinutes} dakika geçerlidir ve yalnızca bir kez kullanılabilir.`,
    'Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz; şifreniz değişmez.',
  ].join('\n');
  const html = layout(`<p>Merhaba ${escapeHtml(fullName)},</p>
<p>Hesabınız için şifre sıfırlama isteği aldık. Yeni şifrenizi belirlemek için aşağıdaki düğmeye tıklayın:</p>
${button(link, 'Şifremi sıfırla')}
<p style="font-size:13px;color:#475569">Düğme çalışmazsa bu adresi tarayıcınıza yapıştırın:<br>${escapeHtml(link)}</p>
<p>Bağlantı <b>${ttlMinutes} dakika</b> geçerlidir ve yalnızca bir kez kullanılabilir.
Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz; şifreniz değişmez.</p>`);
  return { subject, text, html, link };
}

function deadlineReminderEmail({ fullName, assignmentId, title, courseCode, courseName, dueAt }) {
  const link = `${appUrl()}/assignments/${assignmentId}`;
  const due = formatDate(dueAt);
  const subject = `Teslime 24 saatten az kaldı: ${title}`;
  const text = [
    `Merhaba ${fullName},`,
    '',
    `${courseCode} ${courseName} dersindeki "${title}" ödevinin teslim tarihi yaklaşıyor.`,
    `Son teslim: ${due}`,
    '',
    'Henüz teslim yapmadınız. Ödeve buradan ulaşabilirsiniz:',
    link,
  ].join('\n');
  const html = layout(`<p>Merhaba ${escapeHtml(fullName)},</p>
<p><b>${escapeHtml(courseCode)} ${escapeHtml(courseName)}</b> dersindeki <b>"${escapeHtml(title)}"</b> ödevinin teslim tarihi yaklaşıyor.</p>
<p>Son teslim: <b>${escapeHtml(due)}</b></p>
<p>Henüz teslim yapmadınız.</p>
${button(link, 'Ödevi aç')}`);
  return { subject, text, html, link };
}

module.exports = { passwordResetEmail, deadlineReminderEmail, escapeHtml, appUrl };
