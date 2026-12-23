// Teslim süresi kararı (#17). Yalnızca sunucu saatine bakılır; `now` yalnızca testlerde
// saati sabitlemek içindir, uçlardan istemci saati geçirilmez.
const { AppError } = require('../errors');

// db: query(text, params) metodu olan herhangi bir pg nesnesi (pool ya da transaction client'ı).
// Döner: { allowed: true, isLate, dueAt }. Süre dolmuşsa 403 DEADLINE_PASSED, ödev yoksa
// yayında değilse ya da öğrenciye atanmamışsa 404 NOT_FOUND fırlatır.
async function checkDeadline(db, assignmentId, studentId, now = new Date()) {
  const { rows: [row] } = await db.query(
    // Ek süre: grup ödevinde grubun üyelerine verilmiş ek sürelerin en geç olanı (extension_due_at)
    `SELECT a.due_at, a.late_policy, a.late_window_hours, extension_due_at(a.id, $2) AS new_due_at
       FROM assignments a
      WHERE a.id = $1 AND a.is_published AND is_assigned_to(a.id, $2)`,
    [assignmentId, studentId],
  );
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Ödev bulunamadı');

  // Önce ek süre: varsa öğrencinin bitiş tarihi odur
  const dueAt = row.new_due_at || row.due_at;
  if (now <= dueAt) return { allowed: true, isLate: false, dueAt };

  if (row.late_policy === 'penalty') {
    const windowEnd = new Date(dueAt.getTime() + row.late_window_hours * 3600 * 1000);
    if (now <= windowEnd) return { allowed: true, isLate: true, dueAt };
  }
  throw new AppError(403, 'DEADLINE_PASSED', 'Teslim süresi doldu');
}

module.exports = { checkDeadline };
