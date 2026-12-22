-- Ders materyalleri ("Materyaller"): eğitmen dersi konulara/haftalara böler ("1. Hafta: Giriş"),
-- her konuya başlık, açıklama, bağlantılar ve dosyalardan oluşan materyaller ekler.
-- Taslak materyali yalnızca eğitmen görür; yayınlanınca kayıtlı öğrencilere 'material_posted'
-- bildirimi gider. Öğrencinin materyali açması material_views'e yazılır ("12/30 öğrenci açtı").
-- Ödevler de isteğe bağlı olarak bir konuya bağlanabilir (assignments.topic_id).

-- Up Migration

CREATE TABLE course_topics (
  id         INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id  INTEGER     NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  title      TEXT        NOT NULL,
  -- Ders içindeki sıra (0'dan başlar); yeniden sıralamada tüm konular yeniden numaralanır
  position   INTEGER     NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT course_topics_title_check CHECK (btrim(title) <> '' AND char_length(title) <= 200),
  CONSTRAINT course_topics_position_check CHECK (position >= 0)
);

CREATE INDEX course_topics_course_idx ON course_topics (course_id, position, id);

CREATE TABLE course_materials (
  id           INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id    INTEGER     NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  -- Konu silinirse materyal "Konusuz" kalır. Konunun aynı derse ait olması uygulamada denetlenir.
  topic_id     INTEGER     REFERENCES course_topics (id) ON DELETE SET NULL,
  author_id    INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title        TEXT        NOT NULL,
  description  TEXT        NOT NULL DEFAULT '',
  -- Dış bağlantılar (yalnızca http/https; uygulamada doğrulanır)
  links        TEXT[]      NOT NULL DEFAULT '{}',
  -- Konu içindeki sıra
  position     INTEGER     NOT NULL DEFAULT 0,
  is_published BOOLEAN     NOT NULL DEFAULT FALSE,
  published_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT course_materials_title_check CHECK (btrim(title) <> '' AND char_length(title) <= 200),
  CONSTRAINT course_materials_description_check CHECK (char_length(description) <= 10000),
  CONSTRAINT course_materials_links_check CHECK (cardinality(links) <= 20),
  CONSTRAINT course_materials_position_check CHECK (position >= 0)
);

CREATE INDEX course_materials_course_idx ON course_materials (course_id, topic_id, position, id);

-- Materyal dosyaları: diskte storage/materials/<stored_name> (api/src/files/storage.js)
CREATE TABLE material_files (
  id              INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  material_id     INTEGER     NOT NULL REFERENCES course_materials (id) ON DELETE CASCADE,
  uploaded_by     INTEGER     NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  stored_name     UUID        NOT NULL,
  original_name   TEXT        NOT NULL,
  ext             TEXT        NOT NULL,
  size_bytes      INTEGER     NOT NULL,
  checksum_sha256 TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT material_files_stored_name_key UNIQUE (stored_name),
  CONSTRAINT material_files_original_name_check CHECK (btrim(original_name) <> '' AND char_length(original_name) <= 255),
  CONSTRAINT material_files_ext_check CHECK (ext ~ '^[a-z0-9]{1,10}$'),
  CONSTRAINT material_files_size_check CHECK (size_bytes > 0),
  CONSTRAINT material_files_checksum_check CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$')
);

CREATE INDEX material_files_material_idx ON material_files (material_id, id);

-- Öğrenci başına materyal başına bir satır: ilk ve son açılış zamanı
CREATE TABLE material_views (
  material_id     INTEGER     NOT NULL REFERENCES course_materials (id) ON DELETE CASCADE,
  student_id      INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  first_viewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_viewed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (material_id, student_id)
);

-- Ödevler de konulara göre gruplanabilir
ALTER TABLE assignments
  ADD COLUMN topic_id INTEGER REFERENCES course_topics (id) ON DELETE SET NULL;

CREATE INDEX assignments_topic_id_idx ON assignments (topic_id) WHERE topic_id IS NOT NULL;

-- Yeni bildirim türü: material_posted (related_id → ders id'si)
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('assignment_published', 'grade_posted', 'deadline_reminder', 'announcement', 'material_posted'));

-- Down Migration

DELETE FROM notifications WHERE kind = 'material_posted';
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('assignment_published', 'grade_posted', 'deadline_reminder', 'announcement'));

DROP INDEX assignments_topic_id_idx;
ALTER TABLE assignments DROP COLUMN topic_id;

DROP TABLE material_views;
DROP TABLE material_files;
DROP TABLE course_materials;
DROP TABLE course_topics;
