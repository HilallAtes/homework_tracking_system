-- Notları geri verme (Teams Ödevler / Google Classroom benzeri): eğitmenin kaydettiği not
-- önce taslaktır; öğrenci notu, ölçüt puanlarını ve geri bildirimleri ancak not
-- "geri verildiğinde" (returned_at dolu) görür. Taslak notlar ortalamaya girmez.

-- Up Migration

-- NULL: taslak. API taslak notta returned_at'i açıkça NULL yazar. Varsayılan now():
-- doğrudan SQL ile eklenen notlar (eski veri, dış betikler) önceki davranışı korur.
ALTER TABLE grades ADD COLUMN returned_at TIMESTAMPTZ DEFAULT now();
ALTER TABLE grades ADD COLUMN returned_by INTEGER REFERENCES users (id) ON DELETE SET NULL;

-- Mevcut tüm notlar zaten öğrenciye görünüyordu: notlandığı anda geri verilmiş sayılır
UPDATE grades SET returned_at = graded_at, returned_by = graded_by;

-- Eğitmen ekranındaki "geri verilmemiş notlar" sorgusu için
CREATE INDEX grades_unreturned_idx ON grades (submission_id) WHERE returned_at IS NULL;

-- Ortalama görünümü yalnızca geri verilmiş notları sayar; taslak not "notsuz" gibi davranır
-- (missing_counts_as_zero açıksa 0, kapalıysa ortalamaya girmez).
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

-- Down Migration

-- Görünüm eski hâline döner (tüm notlar sayılır)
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
      LEFT JOIN grades g ON g.submission_id = s.id
     WHERE s.assignment_id = a.id AND s.student_id = e.student_id
     ORDER BY s.version DESC
     LIMIT 1
  ) l ON TRUE
) per
GROUP BY per.course_id, per.student_id;

DROP INDEX grades_unreturned_idx;
ALTER TABLE grades DROP COLUMN returned_by;
ALTER TABLE grades DROP COLUMN returned_at;
