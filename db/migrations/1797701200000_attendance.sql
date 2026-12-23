-- Yoklama (Moodle Attendance / Teams ders katılımı gibi).
--
-- 1) attendance_sessions: eğitmenin bir ders için açtığı yoklama oturumu ("3. Hafta Ders").
--    İsteğe bağlı olarak kısa bir kodla öğrencinin kendi yoklamasını vermesi (self check-in)
--    açılabilir: kod düz metin saklanmaz, yalnızca SHA-256 özeti tutulur; checkin_expires_at
--    geçince kod geçersizdir.
-- 2) attendance_records: oturum başına öğrenci başına tek kayıt (Var / Geç / Yok / İzinli).
-- 3) attendance_checkin_attempts: kodla yoklamada yanlış deneme sayacı (oturum + öğrenci başına).
--
-- Yoklama notlara/ortalamaya etki etmez (student_course_average görünümüne dokunulmaz).

-- Up Migration

CREATE TABLE attendance_sessions (
  id                 INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id          INTEGER     NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  starts_at          TIMESTAMPTZ NOT NULL,
  title              TEXT        NOT NULL DEFAULT '',
  -- Büyük harfe çevrilmiş kodun SHA-256 özeti (hex); NULL: kodla yoklama hiç açılmadı
  checkin_code_hash  TEXT,
  checkin_expires_at TIMESTAMPTZ,
  created_by         INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT attendance_sessions_title_check CHECK (char_length(title) <= 200),
  CONSTRAINT attendance_sessions_code_hash_check CHECK (checkin_code_hash IS NULL OR checkin_code_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT attendance_sessions_checkin_check CHECK ((checkin_code_hash IS NULL) = (checkin_expires_at IS NULL))
);

CREATE INDEX attendance_sessions_course_idx ON attendance_sessions (course_id, starts_at, id);

CREATE TABLE attendance_records (
  id         INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id INTEGER     NOT NULL REFERENCES attendance_sessions (id) ON DELETE CASCADE,
  student_id INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status     TEXT        NOT NULL,
  note       TEXT        NOT NULL DEFAULT '',
  -- İşaretleyen: eğitmen ya da kodla yoklamada öğrencinin kendisi
  marked_by  INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  marked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT attendance_records_session_student_key UNIQUE (session_id, student_id),
  CONSTRAINT attendance_records_status_check CHECK (status IN ('present', 'late', 'absent', 'excused')),
  CONSTRAINT attendance_records_note_check CHECK (char_length(note) <= 500)
);

CREATE INDEX attendance_records_student_idx ON attendance_records (student_id);

CREATE TABLE attendance_checkin_attempts (
  session_id   INTEGER     NOT NULL REFERENCES attendance_sessions (id) ON DELETE CASCADE,
  student_id   INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  failed_count INTEGER     NOT NULL DEFAULT 0,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, student_id),
  CONSTRAINT attendance_checkin_attempts_count_check CHECK (failed_count >= 0)
);

-- Down Migration

DROP TABLE attendance_checkin_attempts;
DROP TABLE attendance_records;
DROP TABLE attendance_sessions;
