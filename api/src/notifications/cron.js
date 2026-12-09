const cron = require('node-cron');
const { pool } = require('../db');
const { notify } = require('./notify');

const REMINDER_WINDOW_HOURS = 24;

function log(...args) {
  if (process.env.NODE_ENV !== 'test') console.log('[cron]', ...args);
}

// "Teslime 24 saat kaldı" bildirimi (#25).
// Teslim tarihi (now, now + 24 saat] aralığına düşen yayındaki ödevlerde, derse kayıtlı,
// aktif ve henüz hiç teslim yapmamış öğrencilere gider. Daha önce bu ödev için hatırlatma
// almış öğrenci atlanır; aynı işi iki kez çalıştırmak ikinci bildirim üretmez
// (notifications_deadline_reminder_once ayrıca veritabanında da engeller).
// now: testlerde ve elle çalıştırmada saati sabitlemek için; normalde sunucu saati.
// Döner: gönderilen bildirim sayısı.
async function sendDeadlineReminders(now = new Date(), { db = pool } = {}) {
  const { rows } = await db.query(
    `SELECT a.id, a.title, array_agg(e.student_id ORDER BY e.student_id) AS student_ids
     FROM assignments a
     JOIN enrollments e ON e.course_id = a.course_id
     JOIN users u ON u.id = e.student_id AND u.is_active
     WHERE a.is_published
       AND a.due_at > $1
       AND a.due_at <= $1 + make_interval(hours => $2)
       AND NOT EXISTS (
         SELECT 1 FROM submissions s WHERE s.assignment_id = a.id AND s.student_id = e.student_id)
       AND NOT EXISTS (
         SELECT 1 FROM notifications n
         WHERE n.kind = 'deadline_reminder' AND n.related_id = a.id AND n.user_id = e.student_id)
     GROUP BY a.id, a.title`,
    [now, REMINDER_WINDOW_HOURS],
  );

  let sent = 0;
  for (const a of rows) {
    sent += await notify(a.student_ids, 'deadline_reminder', `Teslime 24 saatten az kaldı: ${a.title}`, a.id, { db });
  }
  return sent;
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

module.exports = { sendDeadlineReminders, startCron, REMINDER_WINDOW_HOURS };

