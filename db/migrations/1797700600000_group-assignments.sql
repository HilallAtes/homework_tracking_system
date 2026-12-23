-- Grup ödevleri (Teams / Canvas grup çalışması): eğitmen ödevi "grup ödevi" yapar ve
-- öğrencileri adlandırılmış gruplara ayırır. Bir öğrenci bir ödevde en fazla bir gruptadır.
-- Grubun herhangi bir üyesi grup adına teslim yükler; teslim gruba aittir (submissions.group_id),
-- sürümler grup başına numaralanır ve not grubun teslimine bir kez girilir; not grubun her
-- üyesi için sayılır (ortalama, raporlar, istatistikler).
--
-- Teslimin "sahibi": group_id NULL ise yükleyen öğrenci (bireysel ödev), doluysa grubun
-- şimdiki üyeleri. Sorgular bunu is_submission_of() ile denetler.

-- Up Migration

ALTER TABLE assignments ADD COLUMN is_group BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE assignment_groups (
  id            INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id INTEGER     NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  name          TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT assignment_groups_name_check CHECK (btrim(name) <> '' AND char_length(name) <= 100),
  CONSTRAINT assignment_groups_assignment_name_key UNIQUE (assignment_id, name),
  -- Üye ve teslim satırlarının bileşik FK hedefi (grup ile ödev tutarlı olsun)
  CONSTRAINT assignment_groups_id_assignment_key UNIQUE (id, assignment_id)
);

CREATE TABLE assignment_group_members (
  group_id      INTEGER NOT NULL,
  -- Denormalize: "öğrenci ödevde en fazla bir grupta" kuralı için
  assignment_id INTEGER NOT NULL,
  student_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, student_id),
  CONSTRAINT assignment_group_members_assignment_student_key UNIQUE (assignment_id, student_id),
  CONSTRAINT assignment_group_members_group_fkey FOREIGN KEY (group_id, assignment_id)
    REFERENCES assignment_groups (id, assignment_id) ON DELETE CASCADE
);

CREATE INDEX assignment_group_members_student_idx ON assignment_group_members (student_id);

-- Grup teslimi: grubu yükleyen üye student_id'dedir. Teslim almış grup silinemez (RESTRICT).
ALTER TABLE submissions ADD COLUMN group_id INTEGER;
ALTER TABLE submissions ADD CONSTRAINT submissions_group_fkey FOREIGN KEY (group_id, assignment_id)
  REFERENCES assignment_groups (id, assignment_id) ON DELETE RESTRICT;

-- Sürüm benzersizliği: bireysel teslimde (ödev, öğrenci, sürüm), grup tesliminde (grup, sürüm).
-- Gruptan gruba taşınan öğrencinin yüklemeleri çakışmasın diye eski kısıt kısmi indekse döner
-- (aynı adı korur).
ALTER TABLE submissions DROP CONSTRAINT submissions_assignment_student_version_key;
CREATE UNIQUE INDEX submissions_assignment_student_version_key
  ON submissions (assignment_id, student_id, version) WHERE group_id IS NULL;
CREATE UNIQUE INDEX submissions_group_version_key
  ON submissions (group_id, version) WHERE group_id IS NOT NULL;
CREATE INDEX submissions_assignment_id_idx ON submissions (assignment_id);

-- Öğrencinin ödevdeki grubu (yoksa NULL)
CREATE FUNCTION group_of(p_assignment_id INTEGER, p_student_id INTEGER)
RETURNS INTEGER
LANGUAGE sql STABLE
AS $$
  SELECT group_id FROM assignment_group_members
   WHERE assignment_id = p_assignment_id AND student_id = p_student_id
$$;

-- Teslim öğrencinin mi? Bireysel teslimde yükleyen öğrenci, grup tesliminde grubun şimdiki üyeleri.
CREATE FUNCTION is_submission_of(p_sub_student_id INTEGER, p_sub_group_id INTEGER, p_student_id INTEGER)
RETURNS BOOLEAN
LANGUAGE sql STABLE
AS $$
  SELECT CASE
    WHEN p_sub_group_id IS NULL THEN p_sub_student_id = p_student_id
    ELSE EXISTS (
      SELECT 1 FROM assignment_group_members
       WHERE group_id = p_sub_group_id AND student_id = p_student_id
    )
  END
$$;

-- Öğrencinin ek süreli bitiş tarihi (ek süre yoksa NULL). Grup ödevinde grubun tüm üyeleri
-- için ortaktır: üyelere verilmiş ek sürelerin en geç olanı.
CREATE FUNCTION extension_due_at(p_assignment_id INTEGER, p_student_id INTEGER)
RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE
AS $$
  SELECT MAX(x.new_due_at)
    FROM extensions x
   WHERE x.assignment_id = p_assignment_id
     AND (x.student_id = p_student_id
          OR x.student_id IN (
            SELECT m.student_id FROM assignment_group_members m
              JOIN assignments a ON a.id = m.assignment_id AND a.is_group
             WHERE m.group_id = group_of(p_assignment_id, p_student_id)
          ))
$$;

-- Ortalama görünümü: grup teslimi (ve notu) grubun her üyesi için sayılır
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

DROP FUNCTION extension_due_at(INTEGER, INTEGER);
DROP FUNCTION is_submission_of(INTEGER, INTEGER, INTEGER);
DROP FUNCTION group_of(INTEGER, INTEGER);

-- Grup teslimleri bireysel modele sığmaz (aynı öğrencinin aynı sürümü olabilir); geri alınırken
-- silinir (notları ve dosya satırları CASCADE ile gider).
DELETE FROM submissions WHERE group_id IS NOT NULL;
DROP INDEX submissions_assignment_id_idx;
DROP INDEX submissions_group_version_key;
DROP INDEX submissions_assignment_student_version_key;
ALTER TABLE submissions ADD CONSTRAINT submissions_assignment_student_version_key
  UNIQUE (assignment_id, student_id, version);
ALTER TABLE submissions DROP CONSTRAINT submissions_group_fkey;
ALTER TABLE submissions DROP COLUMN group_id;

DROP TABLE assignment_group_members;
DROP TABLE assignment_groups;
ALTER TABLE assignments DROP COLUMN is_group;
