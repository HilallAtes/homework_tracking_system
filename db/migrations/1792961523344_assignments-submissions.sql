-- Ödevler (#16) ve öğrenci teslimleri (#17) tabloları.
-- Dosya tablolarının (#12: assignment_files, submission_files) FK hedefleri.

-- Up Migration

CREATE TABLE assignments (
  id                     INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id              INTEGER     NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  title                  TEXT        NOT NULL,
  description            TEXT        NOT NULL DEFAULT '',
  due_at                 TIMESTAMPTZ NOT NULL,
  weight                 INTEGER     NOT NULL DEFAULT 20,
  max_points             INTEGER     NOT NULL DEFAULT 100,
  allowed_extensions     TEXT[]      NOT NULL DEFAULT '{pdf}',
  max_file_size_bytes    INTEGER     NOT NULL DEFAULT 10485760,
  late_policy            TEXT        NOT NULL DEFAULT 'closed',
  late_window_hours      INTEGER     NOT NULL DEFAULT 0,
  late_penalty_percent   INTEGER     NOT NULL DEFAULT 0,
  missing_counts_as_zero BOOLEAN     NOT NULL DEFAULT TRUE,
  is_published           BOOLEAN     NOT NULL DEFAULT FALSE,
  published_at           TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT assignments_title_not_blank CHECK (btrim(title) <> '' AND char_length(title) <= 200),
  CONSTRAINT assignments_weight_positive CHECK (weight > 0),
  CONSTRAINT assignments_max_points_positive CHECK (max_points > 0),
  CONSTRAINT assignments_allowed_extensions_not_empty CHECK (cardinality(allowed_extensions) >= 1),
  -- Azami dosya boyutu: > 0 ve en fazla 50 MB (52428800 bayt, Nginx gövde limiti)
  CONSTRAINT assignments_max_file_size_check CHECK (max_file_size_bytes > 0 AND max_file_size_bytes <= 52428800),
  CONSTRAINT assignments_late_policy_check CHECK (late_policy IN ('closed', 'penalty')),
  CONSTRAINT assignments_late_window_check CHECK (
    (late_policy = 'closed' AND late_window_hours = 0)
    OR (late_policy = 'penalty' AND late_window_hours > 0)
  ),
  CONSTRAINT assignments_late_penalty_check CHECK (
    late_penalty_percent >= 0
    AND late_penalty_percent <= 100
    AND (late_policy = 'penalty' OR late_penalty_percent = 0)
  )
);

CREATE INDEX assignments_course_id_idx ON assignments (course_id);

CREATE TRIGGER assignments_set_updated_at
  BEFORE UPDATE ON assignments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE submissions (
  id            INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Teslim almış ödev silinemez (409 HAS_SUBMISSIONS)
  assignment_id INTEGER     NOT NULL REFERENCES assignments (id) ON DELETE RESTRICT,
  -- Öğrenci hesabı silinmez (pasifleştirilir); teslim geçmişi korunur
  student_id    INTEGER     NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  version       INTEGER     NOT NULL DEFAULT 1,
  is_late       BOOLEAN     NOT NULL DEFAULT FALSE,
  submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT submissions_assignment_student_version_key UNIQUE (assignment_id, student_id, version),
  CONSTRAINT submissions_version_positive CHECK (version >= 1)
);

-- (assignment_id, student_id, version) yönü UNIQUE indeksiyle karşılanıyor;
-- öğrencinin tüm teslimleri sorgusu için student_id indeksi:
CREATE INDEX submissions_student_id_idx ON submissions (student_id);

-- Down Migration

DROP TABLE submissions;
DROP TABLE assignments;
