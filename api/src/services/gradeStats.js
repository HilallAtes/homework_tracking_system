// Ödev bazında not istatistikleri: eğitmenin not dağılımı grafiği için.
// Yalnızca ödevin atandığı ve muaf tutulmamış öğrenciler sayılır; grup notu grubun her üyesi için sayılır. Her öğrencinin SON teslim sürümünün notu kullanılır; puan = points - late_penalty_applied.
const { buildDistribution } = require('./reports');

const round2 = (n) => Math.round(n * 100) / 100;

// values: sayı dizisi. Boşsa tüm alanlar null.
function summarize(values) {
  if (values.length === 0) return { mean: null, median: null, min: null, max: null, stdDev: null };
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((s, v) => s + v, 0) / n;
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  // Popülasyon standart sapması (sınıfın tamamı elimizde)
  const variance = sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
  return {
    mean: round2(mean),
    median: round2(median),
    min: round2(sorted[0]),
    max: round2(sorted[n - 1]),
    stdDev: round2(Math.sqrt(variance)),
  };
}

async function getAssignmentGradeStats(db, assignment) {
  const { rows } = await db.query(
    `SELECT l.submission_id, l.points, l.late_penalty_applied
       FROM enrollments e
       LEFT JOIN LATERAL (
         SELECT s.id AS submission_id, g.points, g.late_penalty_applied
           FROM submissions s
           LEFT JOIN grades g ON g.submission_id = s.id
          WHERE s.assignment_id = $1 AND is_submission_of(s.student_id, s.group_id, e.student_id)
          ORDER BY s.version DESC LIMIT 1
       ) l ON TRUE
      WHERE e.course_id = $2 AND is_assigned_to($1, e.student_id) AND NOT is_excused($1, e.student_id)`,
    [assignment.id, assignment.course_id],
  );

  const maxPoints = assignment.max_points;
  const finals = rows
    .filter((r) => r.points !== null && r.points !== undefined)
    .map((r) => Number(r.points) - Number(r.late_penalty_applied));
  // Yüzdeye çevrilir; azami puanı aşan (ör. bonus) not son aralıkta sayılır
  const percents = finals.map((p) => Math.min(100, (p * 100) / maxPoints));

  return {
    assignmentId: assignment.id,
    maxPoints,
    studentCount: rows.length,
    submittedCount: rows.filter((r) => r.submission_id !== null).length,
    gradedCount: finals.length,
    points: summarize(finals),
    percent: summarize(percents),
    distribution: buildDistribution(percents),
  };
}

module.exports = { getAssignmentGradeStats, summarize };
