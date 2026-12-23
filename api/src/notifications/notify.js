const { pool } = require('../db');

const KINDS = [
  'assignment_published', 'grade_posted', 'deadline_reminder', 'announcement', 'material_posted', 'private_comment',
  'badge_awarded',
];

function logError(err) {
  if (process.env.NODE_ENV !== 'test') console.error('notify() başarısız:', err);
}

// Katmanlar arası sözleşme (docs/api.md): Üye 2 kendi transaction'ını commit ettikten sonra çağırır.
// Asla hata fırlatmaz; bildirim yazılamazsa ana işlem etkilenmez, hata yalnızca loglanır.
// Döner: eklenen bildirim sayısı. Var olmayan kullanıcılar atlanır; deadline_reminder aynı
// öğrenciye aynı ödev için ikinci kez eklenmez (notifications_deadline_reminder_once).
async function notify(userIds, kind, title, relatedId = null, { db = pool } = {}) {
  try {
    if (!KINDS.includes(kind)) throw new Error(`Bilinmeyen bildirim türü: ${kind}`);
    const ids = [...new Set((userIds || []).map(Number))].filter((id) => Number.isInteger(id) && id > 0);
    if (ids.length === 0) return 0;

    const { rowCount } = await db.query(
      `INSERT INTO notifications (user_id, kind, title, related_id)
       SELECT u.id, $2, $3, $4 FROM users u WHERE u.id = ANY($1::int[])
       ON CONFLICT DO NOTHING`,
      [ids, kind, title, relatedId],
    );
    return rowCount;
  } catch (err) {
    logError(err);
    return 0;
  }
}

module.exports = { notify, KINDS };
