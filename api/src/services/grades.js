// Not ve geri bildirim nesneleri (#22). NUMERIC kolonlar pg'den string gelir; JSON'da number döner.
const { pool } = require('../db');
const { notify } = require('../notifications/notify');
const { sameOwner, ownerIds } = require('./submissions');
const { awardForSubmission } = require('./badges');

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
    // null: taslak (öğrenci görmez). Dolu: öğrenciye geri verildi.
    returnedAt: row.returned_at ? iso(row.returned_at) : null,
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

// Ödevdeki taslak notları geri verir (returned_at = now()). Yalnızca öğrencinin SON teslim
// sürümündeki (grup ödevinde grubun son sürümündeki) notlar geri verilir. submissionIds verilirse
// yalnızca onlar; verilmezse hepsi. Aynı anda iki istek gelirse not bir kez geri verilir.
// Döner: geri verilen notlar [{ submissionId, studentId, groupId, title }] (studentId: yükleyen)
async function returnGrades(db, { assignmentId, submissionIds = null, userId }) {
  const { rows } = await db.query(
    `UPDATE grades g SET returned_at = now(), returned_by = $2
       FROM submissions s JOIN assignments a ON a.id = s.assignment_id
      WHERE g.submission_id = s.id
        AND s.assignment_id = $1
        AND g.returned_at IS NULL
        AND ($3::int[] IS NULL OR s.id = ANY($3::int[]))
        AND s.version = (SELECT MAX(s2.version) FROM submissions s2
                          WHERE s2.assignment_id = s.assignment_id AND ${sameOwner('s2', 's')})
      RETURNING s.id AS submission_id, s.student_id, s.group_id, a.title`,
    [assignmentId, userId, submissionIds],
  );
  return rows
    .map((r) => ({
      submissionId: r.submission_id, studentId: r.student_id, groupId: r.group_id, title: r.title,
    }))
    .sort((a, b) => a.submissionId - b.submissionId);
}

// Geri verilen her not için öğrenciye grade_posted bildirimi (related_id = teslim).
// Grup tesliminde grubun tüm üyeleri bildirim alır. Ardından "Tam Puan" gibi rozetler hesaplanır.
async function notifyGradePosted(items) {
  for (const it of items) {
    const ids = await ownerIds(pool, it);
    if (ids.length > 0) await notify(ids, 'grade_posted', `Notunuz girildi: ${it.title}`, it.submissionId);
    await awardForSubmission(it.submissionId);
  }
}

module.exports = {
  formatGrade, formatFeedback, GRADE_SELECT, FEEDBACK_SELECT, round2, returnGrades, notifyGradePosted,
};
