-- Dereceli puanlama anahtarı (rubrik): ödev başına ölçütler ve not başına ölçüt puanları.
-- Ölçütlerin azami puanları toplamı ödevin max_points değerine eşit olmalıdır (API'de denetlenir).

-- Up Migration

CREATE TABLE rubric_criteria (
  id            INTEGER      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id INTEGER      NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  -- Ölçütlerin gösterim sırası (0'dan başlar)
  position      INTEGER      NOT NULL CHECK (position >= 0),
  title         TEXT         NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 200),
  description   TEXT         NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  max_points    NUMERIC(6,2) NOT NULL CHECK (max_points > 0),
  -- Performans düzeyleri: [{ "label": "Mükemmel", "points": 10 }, ...] (sıralı, boş olabilir)
  levels        JSONB        NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(levels) = 'array'),
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT rubric_criteria_assignment_position_key UNIQUE (assignment_id, position)
);

CREATE TABLE grade_rubric_scores (
  id           INTEGER      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grade_id     INTEGER      NOT NULL REFERENCES grades (id) ON DELETE CASCADE,
  criterion_id INTEGER      NOT NULL REFERENCES rubric_criteria (id) ON DELETE CASCADE,
  points       NUMERIC(6,2) NOT NULL CHECK (points >= 0),
  comment      TEXT         NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000),
  -- Not başına ölçütte tek puan
  CONSTRAINT grade_rubric_scores_grade_criterion_key UNIQUE (grade_id, criterion_id)
);

CREATE INDEX grade_rubric_scores_criterion_id_idx ON grade_rubric_scores (criterion_id);

-- Down Migration

DROP TABLE grade_rubric_scores;
DROP TABLE rubric_criteria;
