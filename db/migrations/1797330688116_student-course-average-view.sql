-- Dinamik ortalama (#23): hiçbir tabloda saklanmaz, her sorguda hesaplanır.
-- Ölçek 0–100. Her ödevin yüzdesi (puan − geç cezası) / azami puan × 100'dür; ortalama
-- ödev ağırlıklarıyla tartılır. Yalnızca yayındaki ödevler ve öğrencinin SON teslim sürümü sayılır.
-- Notsuz ödev, missing_counts_as_zero açıksa 0 sayılır; kapalıysa ortalamaya girmez.
-- Sayılacak ödev yoksa average NULL'dır.

-- Up Migration

CREATE VIEW student_course_average AS
SELECT
  per.course_id,
  per.student_id,
  ROUND(
    SUM(COALESCE(per.pct, 0) * per.weight) FILTER (WHERE per.counts)
    / NULLIF(SUM(per.weight) FILTER (WHERE per.counts), 0),
    2
  ) AS average
FROM (
  SELECT
    e.course_id,
    e.student_id,
    a.weight,
    (l.grade_id IS NOT NULL OR a.missing_counts_as_zero) AS counts,
    (l.points - l.late_penalty_applied) / a.max_points * 100 AS pct
  FROM enrollments e
  LEFT JOIN assignments a ON a.course_id = e.course_id AND a.is_published
  LEFT JOIN LATERAL (
    SELECT g.id AS grade_id, g.points, g.late_penalty_applied
      FROM submissions s
      LEFT JOIN grades g ON g.submission_id = s.id
     WHERE s.assignment_id = a.id AND s.student_id = e.student_id
     ORDER BY s.version DESC
     LIMIT 1
  ) l ON TRUE
) per
GROUP BY per.course_id, per.student_id;

-- Down Migration

DROP VIEW student_course_average;
