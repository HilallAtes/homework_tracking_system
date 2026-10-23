-- Şema v1 (#4): kullanıcılar, dersler ve derse kayıtlar.
-- Tüm zaman alanları TIMESTAMPTZ; sunucu UTC ile çalışır.

-- Up Migration

-- updated_at alanını her UPDATE'te kendiliğinden yeniler.
-- Sonraki tablolar da (assignments, grades, ...) aynı fonksiyonu kullanır.
CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE users (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         TEXT        NOT NULL,
  full_name     TEXT        NOT NULL,
  password_hash TEXT        NOT NULL,
  role          TEXT        NOT NULL DEFAULT 'student',
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_email_key UNIQUE (email),
  -- E-posta küçük harfle saklanır; "Ali@x.com" ile "ali@x.com" iki ayrı hesap olamaz
  CONSTRAINT users_email_lowercase CHECK (email = lower(email)),
  CONSTRAINT users_role_check CHECK (role IN ('admin', 'instructor', 'student')),
  CONSTRAINT users_full_name_not_blank CHECK (btrim(full_name) <> '')
);

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE courses (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code          TEXT        NOT NULL,
  name          TEXT        NOT NULL,
  term          TEXT        NOT NULL,
  -- Eğitmeni olan ders silinmeden eğitmen hesabı silinemez (pasifleştirilir)
  instructor_id INTEGER     NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  join_code     TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT courses_join_code_key UNIQUE (join_code),
  CONSTRAINT courses_code_not_blank CHECK (btrim(code) <> ''),
  CONSTRAINT courses_name_not_blank CHECK (btrim(name) <> '')
);

CREATE INDEX courses_instructor_id_idx ON courses (instructor_id);

CREATE TRIGGER courses_set_updated_at
  BEFORE UPDATE ON courses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE enrollments (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id   INTEGER     NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  student_id  INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT enrollments_course_student_key UNIQUE (course_id, student_id)
);

-- "Öğrencinin dersleri" sorgusu için; (course_id, ...) yönü UNIQUE indeksiyle zaten karşılanıyor
CREATE INDEX enrollments_student_id_idx ON enrollments (student_id);

-- Down Migration

DROP TABLE enrollments;
DROP TABLE courses;
DROP TABLE users;
DROP FUNCTION set_updated_at();
