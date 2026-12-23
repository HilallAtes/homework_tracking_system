-- Ödeve özel yorumlar (Google Classroom "Özel yorumlar") ve ödevden muaf tutma (Canvas "Excused").
--
-- 1) assignment_private_comments: bir öğrenci ile dersin eğitmeni arasında ödev hakkında özel
--    yazışma. Teslim/not olmadan da kullanılabilir (not geri bildiriminden farkı budur). Konuşma
--    öğrenci başınadır; grup ödevinde de her üyenin kendi konuşması vardır. Yeni mesajda karşı
--    tarafa 'private_comment' bildirimi gider (related_id → ödev id'si).
-- 2) assignment_excusals: eğitmen bir öğrenciyi ödevden muaf tutar. Muaf ödev öğrencinin
--    ortalamasına hiç girmez (eksik ya da sıfır sayılmaz); istatistiklerde, eksik teslim
--    listesinde ve teslim hatırlatmalarında öğrenci atlanır.

-- Up Migration

CREATE TABLE assignment_private_comments (
  id            INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id INTEGER     NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  -- Konuşmanın ait olduğu öğrenci
  student_id    INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- Yazan: öğrencinin kendisi ya da dersin eğitmeni
  author_id     INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body          TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT assignment_private_comments_body_check CHECK (btrim(body) <> '' AND char_length(body) <= 2000)
);

CREATE INDEX assignment_private_comments_thread_idx
  ON assignment_private_comments (assignment_id, student_id, created_at, id);

CREATE TABLE assignment_excusals (
  assignment_id INTEGER     NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  student_id    INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reason        TEXT        NOT NULL DEFAULT '',
  excused_by    INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (assignment_id, student_id),
  CONSTRAINT assignment_excusals_reason_check CHECK (char_length(reason) <= 500)
);

CREATE INDEX assignment_excusals_student_idx ON assignment_excusals (student_id);

-- Öğrenci ödevden muaf mı?
CREATE FUNCTION is_excused(p_assignment_id INTEGER, p_student_id INTEGER)
RETURNS BOOLEAN
LANGUAGE sql STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM assignment_excusals WHERE assignment_id = p_assignment_id AND student_id = p_student_id
  )
$$;

-- Ortalama görünümü: muaf tutulan ödev öğrencinin ortalamasına hiç girmez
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
    AND NOT is_excused(a.id, e.student_id)
  LEFT JOIN LATERAL (
    SELECT g.id AS grade_id, g.points, g.late_penalty_applied
      FROM submissions s
      LEFT JOIN grades g ON g.submission_id = s.id AND g.returned_at IS NOT NULL
     WHERE s.assignment_id = a.id AND is_submission_of(s.student_id, s.group_id, e.student_id)
     ORDER BY s.version DESC
     LIMIT 1
  ) l ON TRUE
) per
GROUP BY per.course_id, per.student_id;

-- Yeni bildirim türü: private_comment (related_id → ödev id'si)
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('assignment_published', 'grade_posted', 'deadline_reminder', 'announcement', 'material_posted',
                  'private_comment'));

-- Down Migration

DELETE FROM notifications WHERE kind = 'private_comment';
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('assignment_published', 'grade_posted', 'deadline_reminder', 'announcement', 'material_posted'));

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
     WHERE s.assignment_id = a.id AND is_submission_of(s.student_id, s.group_id, e.student_id)
     ORDER BY s.version DESC
     LIMIT 1
  ) l ON TRUE
) per
GROUP BY per.course_id, per.student_id;

DROP FUNCTION is_excused(INTEGER, INTEGER);
DROP TABLE assignment_excusals;
DROP TABLE assignment_private_comments;
