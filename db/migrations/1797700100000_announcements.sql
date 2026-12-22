-- Ders duyuruları ("Duyurular"): eğitmen duyuru paylaşır, kayıtlı öğrenciler ve eğitmen yorum yazar.
-- Yeni duyuru dersin öğrencilerine 'announcement' türünde bildirim olarak gider.

-- Up Migration

CREATE TABLE announcements (
  id         INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id  INTEGER     NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  author_id  INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title      TEXT        NOT NULL,
  body       TEXT        NOT NULL,
  is_pinned  BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT announcements_title_check CHECK (btrim(title) <> '' AND char_length(title) <= 200),
  CONSTRAINT announcements_body_check CHECK (btrim(body) <> '' AND char_length(body) <= 10000)
);

-- Ders sayfası listesi: sabitlenenler önce, sonra en yeni
CREATE INDEX announcements_course_list_idx
  ON announcements (course_id, is_pinned DESC, created_at DESC, id DESC);

-- Yorumlar düzdür (yanıt zinciri yok); duyuru silinince yorumları da silinir.
CREATE TABLE announcement_comments (
  id              INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  announcement_id INTEGER     NOT NULL REFERENCES announcements (id) ON DELETE CASCADE,
  author_id       INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body            TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT announcement_comments_body_check CHECK (btrim(body) <> '' AND char_length(body) <= 2000)
);

CREATE INDEX announcement_comments_announcement_idx
  ON announcement_comments (announcement_id, created_at, id);

-- Yeni bildirim türü: announcement (related_id → ders id'si)
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('assignment_published', 'grade_posted', 'deadline_reminder', 'announcement'));

-- Down Migration

DELETE FROM notifications WHERE kind = 'announcement';
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('assignment_published', 'grade_posted', 'deadline_reminder'));

DROP TABLE announcement_comments;
DROP TABLE announcements;
