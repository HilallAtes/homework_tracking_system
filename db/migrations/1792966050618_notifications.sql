-- Bildirimler (#24). Satırları yalnızca notify() (api/src/notifications/notify.js) ekler.

-- Up Migration

CREATE TABLE notifications (
  id         INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       TEXT        NOT NULL,
  title      TEXT        NOT NULL,
  -- assignment_published, deadline_reminder → ödev id'si; grade_posted → teslim id'si.
  -- FK yok: farklı tablolara işaret eder ve kaynak silinse de bildirim geçmişi kalır.
  related_id INTEGER,
  is_read    BOOLEAN     NOT NULL DEFAULT FALSE,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT notifications_kind_check CHECK (kind IN ('assignment_published', 'grade_posted', 'deadline_reminder')),
  CONSTRAINT notifications_title_check CHECK (btrim(title) <> '' AND char_length(title) <= 300),
  CONSTRAINT notifications_read_at_check CHECK (is_read = (read_at IS NOT NULL))
);

-- Bildirim merkezi: kullanıcının bildirimleri en yeni önce
CREATE INDEX notifications_user_created_idx ON notifications (user_id, created_at DESC, id DESC);

-- "Teslime 24 saat kaldı" bir öğrenciye aynı ödev için yalnızca bir kez gider (#25)
CREATE UNIQUE INDEX notifications_deadline_reminder_once
  ON notifications (user_id, related_id)
  WHERE kind = 'deadline_reminder';

-- Down Migration

DROP TABLE notifications;
