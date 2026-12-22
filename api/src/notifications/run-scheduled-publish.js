// Zamanlanmış yayın işini elle bir kez çalıştırır (demo / sorun giderme):
//   npm run cron:publish                          → şimdiki saatle
//   npm run cron:publish -- 2026-11-01T21:00:00Z  → verilen saatle
// .env, db.js havuzu oluşturmadan önce yüklenmeli.
require('dotenv').config({ path: require('path').resolve(__dirname, '../../../.env'), quiet: true });
const { pool } = require('../db');
const { publishScheduledAssignments } = require('../services/publish');

const arg = process.argv[2];
const now = arg ? new Date(arg) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`Geçersiz tarih: ${arg}`);
  process.exit(1);
}

publishScheduledAssignments(now)
  .then(({ published, expired }) => {
    console.log(`${now.toISOString()} için ${published.length} ödev yayınlandı`);
    if (expired.length > 0) console.log(`${expired.length} ödevin teslim tarihi geçtiği için zamanlaması iptal edildi`);
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
