-- Öğrenciye özel ek süreler (#17): checkDeadline önce bu tabloya bakar.

-- Up Migration

CREATE TABLE extensions (
  id            INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id INTEGER     NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  student_id    INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  new_due_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Öğrenci başına ödevde tek ek süre; tekrar verilirse öncekinin yerine geçer
  CONSTRAINT extensions_assignment_student_key UNIQUE (assignment_id, student_id)
);

CREATE INDEX extensions_student_id_idx ON extensions (student_id);

CREATE TRIGGER extensions_set_updated_at
  BEFORE UPDATE ON extensions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Down Migration

DROP TABLE extensions;
