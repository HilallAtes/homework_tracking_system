// Ödev yayınlama: elle yayın (POST /api/assignments/:id/publish) ve zamanlanmış yayın işi
// (notifications/cron.js) aynı kuralları ve aynı bildirimi kullanır.
const { pool } = require('../db');
const { AppError } = require('../errors');
const { notify } = require('../notifications/notify');
const { assertFuture } = require('./assignments');
const { assertQuizPublishable, PUBLISHABLE_SQL } = require('./quizzes');

// Yayın güncellemesi: yalnızca taslak satırı değiştirir. İki çalıştırma (iki cron kopyası ya da
// cron + elle yayın) aynı anda gelirse satır kilidi sırayla işletir; ikincisi WHERE'e takılır
// ve satır dönmez, böylece bildirim de ikinci kez gitmez.
const PUBLISH_SET = 'SET is_published = TRUE, published_at = now(), scheduled_publish_at = NULL';

// Ödevin atandığı öğrencilere (atama yoksa dersin tüm öğrencilerine) "Yeni ödev" bildirimi.
// Commit'ten sonra çağrılır; hata fırlatmaz.
async function notifyAssignmentPublished(row, { db = pool } = {}) {
  const { rows } = await db.query(
    'SELECT student_id FROM enrollments WHERE course_id = $1 AND is_assigned_to($2, student_id)',
    [row.course_id, row.id],
  );
  return notify(rows.map((r) => r.student_id), 'assignment_published', `Yeni ödev: ${row.title}`, row.id, { db });
}

// Elle yayın. Döner: yayındaki ödev satırı.
// Hatalar: 409 ALREADY_PUBLISHED, 400 VALIDATION_ERROR (teslim tarihi geçmiş).
async function publishAssignment(assignmentId, { db = pool } = {}) {
  const client = await db.connect();
  let row;
  try {
    await client.query('BEGIN');
    ({ rows: [row] } = await client.query('SELECT * FROM assignments WHERE id = $1 FOR UPDATE', [assignmentId]));
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');
    if (row.is_published) throw new AppError(409, 'ALREADY_PUBLISHED', 'Ödev zaten yayında');
    assertFuture(row.due_at, 'dueAt');
    // Quiz: en az bir soru ve soru puanları toplamı = azami puan
    await assertQuizPublishable(client, row);
    ({ rows: [row] } = await client.query(
      `UPDATE assignments ${PUBLISH_SET} WHERE id = $1 AND is_published = FALSE RETURNING *`,
      [assignmentId],
    ));
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await notifyAssignmentPublished(row, { db });
  return row;
}

// Zamanlanmış yayın işi: yayın zamanı (scheduled_publish_at) gelmiş taslakları yayına alır ve
// elle yayınla aynı bildirimi gönderir. Teslim tarihi bu arada geçmiş ödev (ör. sunucu uzun süre
// kapalı kaldıysa) yayınlanmaz; zamanlaması temizlenir ve taslak olarak kalır.
// now: testlerde saati sabitlemek için; normalde sunucu saati.
// Döner: { published: yayınlanan ödev satırları, expired: zamanlaması düşürülen ödev id'leri }
async function publishScheduledAssignments(now = new Date(), { db = pool } = {}) {
  const { rows: published } = await db.query(
    `UPDATE assignments ${PUBLISH_SET}
      WHERE is_published = FALSE
        AND scheduled_publish_at IS NOT NULL
        AND scheduled_publish_at <= $1
        AND due_at > $1
        AND ${PUBLISHABLE_SQL}
      RETURNING *`,
    [now],
  );
  const { rows: expired } = await db.query(
    `UPDATE assignments SET scheduled_publish_at = NULL
      WHERE is_published = FALSE
        AND scheduled_publish_at IS NOT NULL
        AND scheduled_publish_at <= $1
        AND due_at <= $1
      RETURNING id`,
    [now],
  );

  for (const row of published) await notifyAssignmentPublished(row, { db });
  return { published, expired: expired.map((r) => r.id) };
}

module.exports = { publishAssignment, publishScheduledAssignments, notifyAssignmentPublished };
