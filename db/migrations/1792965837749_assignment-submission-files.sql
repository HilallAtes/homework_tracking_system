-- Dosya tabloları (#12): eğitmenin yönerge dosyaları ve öğrenci teslim dosyaları.
-- Dosyanın kendisi diskte storage/<tür>/<stored_name> altındadır (api/src/files/storage.js);
-- burada yalnızca diskteki UUID ad, orijinal ad ve doğrulama bilgileri tutulur.

-- Up Migration

CREATE TABLE assignment_files (
  id              INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Ödev silinirse yönerge dosyalarının satırları da silinir
  assignment_id   INTEGER     NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  uploaded_by     INTEGER     NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  stored_name     UUID        NOT NULL,
  original_name   TEXT        NOT NULL,
  ext             TEXT        NOT NULL,
  size_bytes      INTEGER     NOT NULL,
  checksum_sha256 TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT assignment_files_stored_name_key UNIQUE (stored_name),
  CONSTRAINT assignment_files_original_name_check CHECK (btrim(original_name) <> '' AND char_length(original_name) <= 255),
  CONSTRAINT assignment_files_ext_check CHECK (ext ~ '^[a-z0-9]{1,10}$'),
  CONSTRAINT assignment_files_size_check CHECK (size_bytes > 0),
  CONSTRAINT assignment_files_checksum_check CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$')
);

CREATE INDEX assignment_files_assignment_id_idx ON assignment_files (assignment_id);

CREATE TABLE submission_files (
  id              INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Her teslim sürümü tek dosyadır; dosyanın sahibi submissions.student_id'dir
  submission_id   INTEGER     NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  stored_name     UUID        NOT NULL,
  original_name   TEXT        NOT NULL,
  ext             TEXT        NOT NULL,
  size_bytes      INTEGER     NOT NULL,
  checksum_sha256 TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT submission_files_submission_id_key UNIQUE (submission_id),
  CONSTRAINT submission_files_stored_name_key UNIQUE (stored_name),
  CONSTRAINT submission_files_original_name_check CHECK (btrim(original_name) <> '' AND char_length(original_name) <= 255),
  CONSTRAINT submission_files_ext_check CHECK (ext ~ '^[a-z0-9]{1,10}$'),
  CONSTRAINT submission_files_size_check CHECK (size_bytes > 0),
  CONSTRAINT submission_files_checksum_check CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$')
);

-- Down Migration

DROP TABLE submission_files;
DROP TABLE assignment_files;
