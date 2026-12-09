// Teslim hatırlatmasını elle bir kez çalıştırır (demo / sorun giderme):
//   npm run cron:reminders                          → şimdiki saatle
//   npm run cron:reminders -- 2026-11-01T21:00:00Z  → verilen saatle
// .env, db.js havuzu oluşturmadan önce yüklenmeli.
require('dotenv').config({ path: require('path').resolve(__dirname, '../../../.env'), quiet: true });
const { pool } = require('../db');
const { sendDeadlineReminders } = require('./cron');

const arg = process.argv[2];
const now = arg ? new Date(arg) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`Geçersiz tarih: ${arg}`);
  process.exit(1);
}

sendDeadlineReminders(now)
  .then((sent) => console.log(`${now.toISOString()} için ${sent} teslim hatırlatması gönderildi`))
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
