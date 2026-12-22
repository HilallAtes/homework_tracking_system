-- Ödevi yalnızca seçili öğrencilere atama. Bir ödevin hiç satırı yoksa ödev dersin tüm
-- öğrencilerine atanmıştır (eski davranış; mevcut veri değişmez). Satır varsa ödevi yalnızca
-- bu öğrenciler görür, teslim eder, hatırlatma ve bildirim alır; ortalamaları ve raporlar da
-- yalnızca bu öğrencileri sayar. Öğrencilerin derse kayıtlı olması API'de denetlenir.

-- Up Migration

CREATE TABLE assignment_assignees (
  assignment_id INTEGER NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  student_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (assignment_id, student_id)
);

CREATE INDEX assignment_assignees_student_idx ON assignment_assignees (student_id);

-- Ödev öğrenciye atanmış mı? Atama listesi boşsa herkese atanmıştır.
-- Sorgularda enrollments ile assignments birleşiminin ek koşulu olarak kullanılır.
CREATE FUNCTION is_assigned_to(p_assignment_id INTEGER, p_student_id INTEGER)
RETURNS BOOLEAN
LANGUAGE sql STABLE
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM assignment_assignees WHERE assignment_id = p_assignment_id)
      OR EXISTS (
        SELECT 1 FROM assignment_assignees
         WHERE assignment_id = p_assignment_id AND student_id = p_student_id
      )
$$;

-- Ortalama görünümü: öğrenciye atanmamış ödev ortalamaya girmez (eksik/0 sayılmaz)
CREATE OR REPLACE VIEW student_course_average AS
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
    AND is_assigned_to(a.id, e.student_id)
  LEFT JOIN LATERAL (
    SELECT g.id AS grade_id, g.points, g.late_penalty_applied
      FROM submissions s
      LEFT JOIN grades g ON g.submission_id = s.id AND g.returned_at IS NOT NULL
     WHERE s.assignment_id = a.id AND s.student_id = e.student_id
     ORDER BY s.version DESC
     LIMIT 1
  ) l ON TRUE
) per
GROUP BY per.course_id, per.student_id;

-- Down Migration

CREATE OR REPLACE VIEW student_course_average AS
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
      LEFT JOIN grades g ON g.submission_id = s.id AND g.returned_at IS NOT NULL
     WHERE s.assignment_id = a.id AND s.student_id = e.student_id
     ORDER BY s.version DESC
     LIMIT 1
  ) l ON TRUE
) per
GROUP BY per.course_id, per.student_id;

DROP FUNCTION is_assigned_to(INTEGER, INTEGER);
DROP TABLE assignment_assignees;
