const cron = require('node-cron');
const { pool } = require('../db');
const { notify } = require('./notify');
const { sendMail } = require('../mail/mailer');
const { deadlineReminderEmail } = require('../mail/templates');
const { publishScheduledAssignments } = require('../services/publish');

const REMINDER_WINDOW_HOURS = 24;

function log(...args) {
  if (process.env.NODE_ENV !== 'test') console.log('[cron]', ...args);
}

// "Teslime 24 saat kaldı" bildirimi (#25) ve aynı içerikte e-posta hatırlatması.
// Teslim tarihi (now, now + 24 saat] aralığına düşen yayındaki ödevlerde, derse kayıtlı,
// ödevin atandığı, muaf tutulmamış, aktif ve henüz hiç teslim yapmamış öğrencilere gider. Daha önce bu ödev için hatırlatma
// almış öğrenci atlanır; aynı işi iki kez çalıştırmak ikinci bildirim üretmez
// (notifications_deadline_reminder_once ayrıca veritabanında da engeller).
// now: testlerde ve elle çalıştırmada saati sabitlemek için; normalde sunucu saati.
// Döner: gönderilen bildirim sayısı.
async function sendDeadlineReminders(now = new Date(), { db = pool } = {}) {
  const { rows } = await db.query(
    `SELECT a.id, a.title, a.due_at, c.code AS course_code, c.name AS course_name,
            array_agg(e.student_id ORDER BY e.student_id) AS student_ids
     FROM assignments a
     JOIN courses c ON c.id = a.course_id
     JOIN enrollments e ON e.course_id = a.course_id AND is_assigned_to(a.id, e.student_id)
     JOIN users u ON u.id = e.student_id AND u.is_active
     WHERE a.is_published
       AND NOT is_excused(a.id, e.student_id)
       AND a.due_at > $1
       AND a.due_at <= $1 + make_interval(hours => $2)
       AND NOT EXISTS (
         SELECT 1 FROM submissions s
          WHERE s.assignment_id = a.id AND is_submission_of(s.student_id, s.group_id, e.student_id))
       AND NOT EXISTS (
         SELECT 1 FROM notifications n
         WHERE n.kind = 'deadline_reminder' AND n.related_id = a.id AND n.user_id = e.student_id)
     GROUP BY a.id, a.title, a.due_at, c.code, c.name`,
    [now, REMINDER_WINDOW_HOURS],
  );

  let sent = 0;
  for (const a of rows) {
    const count = await notify(a.student_ids, 'deadline_reminder', `Teslime 24 saatten az kaldı: ${a.title}`, a.id, { db });
    sent += count;
    // Bildirim yazıldıysa aynı öğrencilere e-posta da gider. Bildirimin "bir kez" kuralı
    // e-postayı da tekrardan korur: bir sonraki çalıştırmada bu öğrenciler sorguya girmez.
    if (count > 0 && emailsEnabled()) await emailReminders(a, { db });
  }
  return sent;
}

function emailsEnabled() {
  return process.env.REMINDER_EMAILS_ENABLED !== 'false';
}

// E-posta hatası bildirimi ya da diğer öğrencileri etkilemez (sendMail hata fırlatmaz).
async function emailReminders(assignment, { db = pool } = {}) {
  const { rows: students } = await db.query(
    'SELECT email, full_name FROM users WHERE id = ANY($1::int[]) AND is_active',
    [assignment.student_ids],
  );
  for (const s of students) {
    const mail = deadlineReminderEmail({
      fullName: s.full_name,
      assignmentId: assignment.id,
      title: assignment.title,
      courseCode: assignment.course_code,
      courseName: assignment.course_name,
      dueAt: assignment.due_at,
    });
    await sendMail({ to: s.email, subject: mail.subject, text: mail.text, html: mail.html });
  }
  return students.length;
}

// Her saat başı çalışır. index.js açılışta bir kez çağırır; testlerde başlatılmaz.
function startCron({ schedule = '0 * * * *' } = {}) {
  const task = cron.schedule(schedule, async () => {
    try {
      const sent = await sendDeadlineReminders();
      if (sent > 0) log(`${sent} teslim hatırlatması gönderildi`);
    } catch (err) {
      console.error('[cron] teslim hatırlatması başarısız:', err);
    }
  }, { name: 'deadline-reminders', noOverlap: true });
  log(`teslim hatırlatması zamanlandı (${schedule})`);
  return task;
}

// Zamanlanmış yayın işi her dakika çalışır (yayın zamanı en geç bir dakika gecikmeyle uygulanır).
// index.js startCron ile birlikte başlatır; testlerde başlatılmaz.
function startScheduledPublishCron({ schedule = '* * * * *' } = {}) {
  const task = cron.schedule(schedule, () => runScheduledPublish(), { name: 'scheduled-publish', noOverlap: true });
  log(`zamanlanmış yayın işi zamanlandı (${schedule})`);
  return task;
}

// Zamanlanmış yayın işinin tek çalıştırması; hata fırlatmaz, yalnızca loglar.
async function runScheduledPublish(now = new Date()) {
  try {
    const { published, expired } = await publishScheduledAssignments(now);
    if (published.length > 0) log(`${published.length} ödev zamanlanmış yayınla yayınlandı`);
    if (expired.length > 0) log(`${expired.length} ödevin teslim tarihi geçtiği için zamanlanmış yayını iptal edildi`);
    return { published, expired };
  } catch (err) {
    console.error('[cron] zamanlanmış yayın başarısız:', err);
    return { published: [], expired: [] };
  }
}

module.exports = {
  sendDeadlineReminders, runScheduledPublish, startCron, startScheduledPublishCron, REMINDER_WINDOW_HOURS,
};

