// Not ve geri bildirim nesneleri (#22). NUMERIC kolonlar pg'den string gelir; JSON'da number döner.
const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const round2 = (n) => Math.round(n * 100) / 100;

// grades satırı (+ graded_by_name) → docs/api.md "Grade"
function formatGrade(row) {
  const points = Number(row.points);
  const latePenaltyApplied = Number(row.late_penalty_applied);
  return {
    id: row.id,
    submissionId: row.submission_id,
    points,
    latePenaltyApplied,
    finalPoints: round2(points - latePenaltyApplied),
    gradedBy: { id: row.graded_by, fullName: row.graded_by_name },
    gradedAt: iso(row.graded_at),
    updatedAt: iso(row.updated_at),
  };
}

// feedback satırı (+ author_name, author_role) → "Feedback"
function formatFeedback(row) {
  return {
    id: row.id,
    gradeId: row.grade_id,
    author: { id: row.author_id, fullName: row.author_name, role: row.author_role },
    body: row.body,
    createdAt: iso(row.created_at),
  };
}

const GRADE_SELECT = `
  SELECT g.*, u.full_name AS graded_by_name
    FROM grades g JOIN users u ON u.id = g.graded_by
`;

const FEEDBACK_SELECT = `
  SELECT f.*, u.full_name AS author_name, u.role AS author_role
    FROM feedback f JOIN users u ON u.id = f.author_id
`;

module.exports = { formatGrade, formatFeedback, GRADE_SELECT, FEEDBACK_SELECT, round2 };
