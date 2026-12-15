-- Notlar (grades) ve geri bildirimler (feedback) (#22).

-- Up Migration

CREATE TABLE grades (
  id                   INTEGER      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Teslim başına tek not; teslim silinirse not da silinir
  submission_id        INTEGER      NOT NULL UNIQUE REFERENCES submissions (id) ON DELETE CASCADE,
  points               NUMERIC(6,2) NOT NULL CHECK (points >= 0),
  -- Geç teslim cezası puan cinsindendir; not girilirken sunucuda hesaplanır
  late_penalty_applied NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (late_penalty_applied >= 0 AND late_penalty_applied <= points),
  graded_by            INTEGER      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  graded_at            TIMESTAMPTZ  NOT NULL DEFAULT now(),
  created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TRIGGER grades_set_updated_at
  BEFORE UPDATE ON grades
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE feedback (
  id         INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grade_id   INTEGER     NOT NULL REFERENCES grades (id) ON DELETE CASCADE,
  author_id  INTEGER     NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  body       TEXT        NOT NULL CHECK (btrim(body) <> '' AND char_length(body) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX feedback_grade_id_created_at_idx ON feedback (grade_id, created_at);

-- Down Migration

DROP TABLE feedback;
DROP TABLE grades;
