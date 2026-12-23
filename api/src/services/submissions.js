// Teslim kaydı oluşturma (#17).

// tx: çağıranın açtığı transaction'daki client; BEGIN/COMMIT/ROLLBACK burada yapılmaz.
// Aynı (ödev, öğrenci) — grup ödevinde aynı (ödev, grup) — için eşzamanlı iki çağrı transaction
// düzeyinde kilitle sıraya girer, böylece sürüm numaraları çakışmaz.
// groupId: grup ödevinde yükleyenin grubu; sürümler grup başına numaralanır.
// Döner: { id, version, isLate, submittedAt, groupId }.
async function createSubmission(tx, {
  assignmentId, studentId, isLate, groupId = null,
}) {
  // Grup kilidi negatif anahtarla alınır; öğrenci kimlikleriyle çakışmaz
  await tx.query('SELECT pg_advisory_xact_lock($1, $2)', [assignmentId, groupId ? -groupId : studentId]);
  const { rows: [row] } = await tx.query(
    `INSERT INTO submissions (assignment_id, student_id, version, is_late, group_id)
     SELECT $1, $2, COALESCE(MAX(version), 0) + 1, $3, $4::int
       FROM submissions
      WHERE assignment_id = $1
        AND CASE WHEN $4::int IS NULL THEN student_id = $2 AND group_id IS NULL ELSE group_id = $4::int END
     RETURNING id, version, is_late, submitted_at, group_id`,
    [assignmentId, studentId, Boolean(isLate), groupId],
  );
  return {
    id: row.id,
    version: row.version,
    isLate: row.is_late,
    submittedAt: row.submitted_at,
    groupId: row.group_id,
  };
}

// SQL parçası: `a` takma adlı teslim `b` ile aynı sahibe mi ait? Grup tesliminde aynı grup,
// bireysel teslimde aynı öğrenci. "Son sürüm" alt sorgularında kullanılır.
const sameOwner = (a, b) => `(${a}.group_id = ${b}.group_id
  OR (${b}.group_id IS NULL AND ${a}.group_id IS NULL AND ${a}.student_id = ${b}.student_id))`;

// Teslimin sahibi öğrenciler: grup tesliminde grubun şimdiki üyeleri, bireyselde yükleyen
async function ownerIds(db, { studentId, groupId }) {
  if (!groupId) return [studentId];
  const { rows } = await db.query(
    'SELECT student_id FROM assignment_group_members WHERE group_id = $1 ORDER BY student_id',
    [groupId],
  );
  return rows.map((r) => r.student_id);
}

module.exports = { createSubmission, sameOwner, ownerIds };
