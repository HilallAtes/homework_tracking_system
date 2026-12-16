// Teslim kaydı oluşturma (#17).

// tx: çağıranın açtığı transaction'daki client; BEGIN/COMMIT/ROLLBACK burada yapılmaz.
// Aynı (ödev, öğrenci) için eşzamanlı iki çağrı transaction düzeyinde kilitle sıraya girer,
// böylece sürüm numaraları çakışmaz. Döner: { id, version, isLate, submittedAt }.
async function createSubmission(tx, { assignmentId, studentId, isLate }) {
  await tx.query('SELECT pg_advisory_xact_lock($1, $2)', [assignmentId, studentId]);
  const { rows: [row] } = await tx.query(
    `INSERT INTO submissions (assignment_id, student_id, version, is_late)
     SELECT $1, $2, COALESCE(MAX(version), 0) + 1, $3
       FROM submissions
      WHERE assignment_id = $1 AND student_id = $2
     RETURNING id, version, is_late, submitted_at`,
    [assignmentId, studentId, Boolean(isLate)],
  );
  return {
    id: row.id,
    version: row.version,
    isLate: row.is_late,
    submittedAt: row.submitted_at,
  };
}

module.exports = { createSubmission };
