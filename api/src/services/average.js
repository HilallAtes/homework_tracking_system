// Dinamik ortalama (#23): öğrenci, sınıf ve pano hesabının tek kaynağı.
// Ortalama saklanmaz; student_course_average görünümünden her çağrıda okunur.
const num = (v) => (v === null || v === undefined ? null : Number(v));
const round2 = (n) => Math.round(n * 100) / 100;
const iso = (d) => (d instanceof Date ? d.toISOString() : d);

// db: query(text, params) metodu olan herhangi bir pg nesnesi
async function getStudentAverage(db, courseId, studentId) {
  const { rows: [row] } = await db.query(
    'SELECT average FROM student_course_average WHERE course_id = $1 AND student_id = $2',
    [courseId, studentId],
  );
  return row ? num(row.average) : null;
}

// Ortalaması null olmayan öğrencilerin ortalamalarının ortalaması (2 ondalık); yoksa null
async function getClassAverage(db, courseId) {
  const { rows: [row] } = await db.query(
    'SELECT ROUND(AVG(average), 2) AS average FROM student_course_average WHERE course_id = $1 AND average IS NOT NULL',
    [courseId],
  );
  return num(row.average);
}

// Dersin her öğrencisi için ortalama (ada göre sıralı); stats ve CSV bunu kullanır
async function getCourseAverages(db, courseId) {
  const { rows } = await db.query(
    `SELECT u.id, u.full_name, u.email, v.average
       FROM student_course_average v JOIN users u ON u.id = v.student_id
      WHERE v.course_id = $1
      ORDER BY u.full_name ASC, u.id ASC`,
    [courseId],
  );
  return rows.map((r) => ({ studentId: r.id, fullName: r.full_name, email: r.email, average: num(r.average) }));
}

// Öğrencinin yayındaki ve kendisine atanmış ödevleri (dueAt artan): durum, not ve ortalamaya girip girmediği.
// Muaf tutulan ödev listede kalır (excused: true) ama ortalamaya girmez.
// Grup ödevinde grubun son teslimi ve notu kullanılır.
async function getStudentItems(db, courseId, studentId) {
  const { rows } = await db.query(
    `SELECT a.id, a.title, a.due_at, a.weight, a.max_points, a.missing_counts_as_zero,
            is_excused(a.id, $2) AS excused, l.is_late, l.grade_id, l.points, l.late_penalty_applied, (l.submission_id IS NOT NULL) AS has_submission
       FROM assignments a
       LEFT JOIN LATERAL (
         SELECT s.id AS submission_id, s.is_late, g.id AS grade_id, g.points, g.late_penalty_applied
           FROM submissions s
           -- Öğrenci görünümü: yalnızca geri verilmiş notlar
           LEFT JOIN grades g ON g.submission_id = s.id AND g.returned_at IS NOT NULL
          WHERE s.assignment_id = a.id AND is_submission_of(s.student_id, s.group_id, $2)
          ORDER BY s.version DESC
          LIMIT 1
       ) l ON TRUE
      WHERE a.course_id = $1 AND a.is_published AND is_assigned_to(a.id, $2)
      ORDER BY a.due_at ASC, a.id ASC`,
    [courseId, studentId],
  );
  return rows.map((r) => {
    let status = 'missing';
    if (r.has_submission) status = r.is_late ? 'late' : 'submitted';
    // Muaf ödev: teslim edilmiş olsa bile ortalamaya girmez
    else if (r.excused) status = 'excused';
    const grade = r.grade_id === null ? null : {
      id: r.grade_id,
      points: Number(r.points),
      latePenaltyApplied: Number(r.late_penalty_applied),
      finalPoints: round2(Number(r.points) - Number(r.late_penalty_applied)),
    };
    return {
      assignmentId: r.id,
      title: r.title,
      dueAt: iso(r.due_at),
      weight: r.weight,
      maxPoints: r.max_points,
      status,
      grade,
      excused: r.excused,
      countsInAverage: !r.excused && (grade !== null || r.missing_counts_as_zero),
    };
  });
}

module.exports = { getStudentAverage, getClassAverage, getCourseAverages, getStudentItems };
