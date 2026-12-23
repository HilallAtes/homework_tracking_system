// Rapor hesapları (#28): ders istatistikleri ve not çizelgesi. Ortalamalar average.js'ten gelir.
// Grup ödevinde grubun teslimi ve notu grubun her üyesi için sayılır (is_submission_of).
const { getClassAverage, getCourseAverages } = require('./average');

const round2 = (n) => Math.round(n * 100) / 100;
const iso = (d) => (d instanceof Date ? d.toISOString() : d);

// Öğrenci ortalamalarının 10'luk aralıklara dağılımı: her zaman 10 aralık, son aralık [90,100] kapalı.
// Ortalaması null olan öğrenci sayılmaz.
function buildDistribution(averages) {
  const bins = Array.from({ length: 10 }, (_, i) => ({ min: i * 10, max: (i + 1) * 10, count: 0 }));
  for (const avg of averages) {
    if (avg === null) continue;
    bins[Math.min(Math.floor(avg / 10), 9)].count += 1;
  }
  return bins;
}

// now: karar sunucu saatine göre verilir (yalnızca testlerde sabitlenir)
async function getCourseStats(db, courseId, now = new Date()) {
  const [{ rows: [{ count: studentCount }] }, classAverage, averages, { rows: assignmentRows }, { rows: missingRows }] = await Promise.all([
    db.query('SELECT COUNT(*)::int AS count FROM enrollments WHERE course_id = $1', [courseId]),
    getClassAverage(db, courseId),
    getCourseAverages(db, courseId),
    // Öğrencinin son sürümüne göre: teslim sayısı (geçler dahil), geç sayısı,
    // notlanan sayısı (taslaklar dahil), geri verilen sayısı ve ceza sonrası notların azami puana göre yüzde ortalaması
    db.query(
      `SELECT a.id, a.title, a.due_at,
              COUNT(e.student_id)::int AS student_count,
              (SELECT COUNT(*)::int FROM assignment_excusals x
                 JOIN enrollments xe ON xe.course_id = a.course_id AND xe.student_id = x.student_id
                WHERE x.assignment_id = a.id AND is_assigned_to(a.id, x.student_id)) AS excused_count,
              COUNT(l.id)::int AS submitted_count,
              COUNT(l.id) FILTER (WHERE l.is_late)::int AS late_count,
              COUNT(l.grade_id)::int AS graded_count,
              COUNT(l.grade_id) FILTER (WHERE l.returned_at IS NOT NULL)::int AS returned_count,
              ROUND(AVG((l.points - l.late_penalty_applied) * 100.0 / a.max_points), 2) AS average_percent
         FROM assignments a
         LEFT JOIN enrollments e ON e.course_id = a.course_id AND is_assigned_to(a.id, e.student_id)
           AND NOT is_excused(a.id, e.student_id)
         LEFT JOIN LATERAL (
           SELECT s.id, s.is_late, g.id AS grade_id, g.points, g.late_penalty_applied, g.returned_at
             FROM submissions s
             LEFT JOIN grades g ON g.submission_id = s.id
            WHERE s.assignment_id = a.id AND is_submission_of(s.student_id, s.group_id, e.student_id)
            ORDER BY s.version DESC LIMIT 1
         ) l ON TRUE
        WHERE a.course_id = $1 AND a.is_published
        GROUP BY a.id
        ORDER BY a.due_at ASC, a.id ASC`,
      [courseId],
    ),
    // Etkin bitiş tarihi (ek süre dahil) geçmiş ödevlerde teslim etmeyenler
    db.query(
      `SELECT a.id AS assignment_id, a.title, u.id AS student_id, u.full_name, u.email
         FROM assignments a
         JOIN enrollments e ON e.course_id = a.course_id AND is_assigned_to(a.id, e.student_id)
         JOIN users u ON u.id = e.student_id
        WHERE a.course_id = $1 AND a.is_published
          AND NOT is_excused(a.id, e.student_id)
          AND COALESCE(extension_due_at(a.id, e.student_id), a.due_at) < $2
          AND NOT EXISTS (
            SELECT 1 FROM submissions s
             WHERE s.assignment_id = a.id AND is_submission_of(s.student_id, s.group_id, e.student_id)
          )
        ORDER BY a.due_at ASC, a.id ASC, u.full_name ASC, u.id ASC`,
      [courseId, now],
    ),
  ]);

  const missingByAssignment = new Map();
  for (const r of missingRows) {
    if (!missingByAssignment.has(r.assignment_id)) {
      missingByAssignment.set(r.assignment_id, { assignmentId: r.assignment_id, title: r.title, students: [] });
    }
    missingByAssignment.get(r.assignment_id).students.push({ id: r.student_id, fullName: r.full_name, email: r.email });
  }

  return {
    studentCount,
    classAverage,
    assignments: assignmentRows.map((a) => ({
      assignmentId: a.id,
      title: a.title,
      dueAt: iso(a.due_at),
      submittedCount: a.submitted_count,
      lateCount: a.late_count,
      // Ödevin atandığı öğrenci sayısına göre (atama yoksa dersin tüm öğrencileri); muaf tutulanlar hariç
      assignedCount: a.student_count,
      excusedCount: a.excused_count,
      missingCount: a.student_count - a.submitted_count,
      submissionRate: a.student_count === 0 ? 0 : round2(a.submitted_count / a.student_count),
      gradedCount: a.graded_count,
      returnedCount: a.returned_count,
      averagePercent: a.average_percent === null ? null : Number(a.average_percent),
    })),
    gradeDistribution: buildDistribution(averages.map((s) => s.average)),
    missingSubmissions: [...missingByAssignment.values()],
  };
}

// CSV hücresi: ; " ve satır sonu içeriyorsa tırnaklanır. Metin hücresi = + - @ (ve sekme/CR) ile
// başlıyorsa başına ' konur (CSV/formül enjeksiyonu). Sayılar metin sayılmaz ve olduğu gibi yazılır.
function csvText(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Türkçe Excel: ondalık ayırıcı virgül
function csvNumber(n) {
  return n === null || n === undefined ? '' : String(n).replace('.', ',');
}

async function buildGradebookCsv(db, courseId) {
  const [{ rows: assignments }, averages, { rows: grades }, { rows: excusals }] = await Promise.all([
    db.query(
      'SELECT id, title FROM assignments WHERE course_id = $1 AND is_published ORDER BY due_at ASC, id ASC',
      [courseId],
    ),
    getCourseAverages(db, courseId),
    // Öğrencinin her ödevdeki SON sürümünün notu (finalPoints). Eğitmen çıktısıdır: taslak
    // notlar da yazılır; Ortalama sütunu ise yalnızca geri verilmiş notlarla hesaplanır.
    db.query(
      `SELECT e.student_id, a.id AS assignment_id,
              ROUND(g.points - g.late_penalty_applied, 2) AS final_points
         FROM enrollments e
         JOIN assignments a ON a.course_id = e.course_id AND a.is_published
           AND is_assigned_to(a.id, e.student_id)
         JOIN LATERAL (
           SELECT s.id FROM submissions s
            WHERE s.assignment_id = a.id AND is_submission_of(s.student_id, s.group_id, e.student_id)
            ORDER BY s.version DESC LIMIT 1
         ) l ON TRUE
         JOIN grades g ON g.submission_id = l.id
        WHERE e.course_id = $1`,
      [courseId],
    ),
    // Muaf tutulan öğrenci–ödev çiftleri: hücreye "Muaf" yazılır
    db.query(
      `SELECT x.student_id, x.assignment_id
         FROM assignment_excusals x JOIN assignments a ON a.id = x.assignment_id
        WHERE a.course_id = $1`,
      [courseId],
    ),
  ]);

  const finalByKey = new Map(grades.map((g) => [`${g.student_id}:${g.assignment_id}`, Number(g.final_points)]));
  const excused = new Set(excusals.map((x) => `${x.student_id}:${x.assignment_id}`));
  const cell = (key) => (excused.has(key) ? 'Muaf' : csvNumber(finalByKey.get(key)));
  const header = ['Ad Soyad', 'E-posta', ...assignments.map((a) => a.title), 'Ortalama'].map(csvText).join(';');
  const lines = averages.map((s) => [
    csvText(s.fullName),
    csvText(s.email),
    ...assignments.map((a) => cell(`${s.studentId}:${a.id}`)),
    csvNumber(s.average),
  ].join(';'));

  // UTF-8 BOM: Excel'de Türkçe karakterler bozulmasın
  const BOM = String.fromCharCode(0xfeff);
  return `${BOM}${[header, ...lines].join('\r\n')}\r\n`;
}

module.exports = { getCourseStats, buildGradebookCsv, buildDistribution, csvText, csvNumber };
