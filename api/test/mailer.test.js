const { sendMail, outbox, clearOutbox, resolveKind } = require('../src/mail/mailer');
const { passwordResetEmail, deadlineReminderEmail } = require('../src/mail/templates');

const ENV_KEYS = ['MAIL_TRANSPORT', 'SMTP_HOST', 'NODE_ENV', 'APP_URL'];
let saved;

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  clearOutbox();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('taşıyıcı seçimi', () => {
  test('testlerde bellek içi kutu kullanılır', () => {
    expect(resolveKind()).toBe('memory');
  });

  test('SMTP_HOST tanımlıysa SMTP seçilir', () => {
    delete process.env.NODE_ENV;
    process.env.SMTP_HOST = 'smtp.ornek.edu.tr';
    expect(resolveKind()).toBe('smtp');
  });

  test('SMTP ayarı yoksa e-posta yalnızca loglanır', () => {
    delete process.env.NODE_ENV;
    delete process.env.SMTP_HOST;
    expect(resolveKind()).toBe('log');
  });

  test('MAIL_TRANSPORT seçimi zorlar', () => {
    process.env.SMTP_HOST = 'smtp.ornek.edu.tr';
    process.env.MAIL_TRANSPORT = 'log';
    expect(resolveKind()).toBe('log');
  });
});

test('log taşıyıcısı e-postayı göndermeden konsola yazar', async () => {
  process.env.MAIL_TRANSPORT = 'log';
  const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
  expect(await sendMail({ to: 'a@b.c', subject: 'Konu', text: 'Metin' })).toBe(true);
  expect(spy.mock.calls[0][0]).toContain('Kime: a@b.c');
  spy.mockRestore();
  expect(outbox).toHaveLength(0);
});

test('SMTP sunucusuna ulaşılamazsa sendMail hata fırlatmaz, false döner', async () => {
  process.env.MAIL_TRANSPORT = 'smtp';
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = '1';
  try {
    expect(await sendMail({ to: 'a@b.c', subject: 'Konu', text: 'Metin' })).toBe(false);
  } finally {
    delete process.env.SMTP_PORT;
  }
});

describe('şablonlar', () => {
  test('şifre sıfırlama bağlantısı APP_URL ile kurulur', () => {
    process.env.APP_URL = 'https://odev.ornek.edu.tr/';
    const mail = passwordResetEmail({ fullName: 'Ali', token: 'abc_-1', ttlMinutes: 30 });
    expect(mail.link).toBe('https://odev.ornek.edu.tr/reset-password?token=abc_-1');
    expect(mail.text).toContain(mail.link);
    expect(mail.text).toContain('30 dakika');
  });

  test('teslim hatırlatmasında kullanıcı verisi HTML olarak kaçışlanır', () => {
    const mail = deadlineReminderEmail({
      fullName: '<b>Ali</b>',
      assignmentId: 7,
      title: 'Ödev <script>alert(1)</script>',
      courseCode: 'CEN317',
      courseName: 'Yazılım',
      dueAt: '2026-11-01T21:00:00Z',
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.text).toContain('2 Kasım 2026 00:00');
    expect(mail.link).toMatch(/\/assignments\/7$/);
  });
});
