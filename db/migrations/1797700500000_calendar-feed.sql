-- Takvim aboneliği (iCalendar): her kullanıcının gizli bir abonelik bağlantısı olabilir.
-- Bağlantıdaki token'ın kendisi saklanmaz, yalnızca SHA-256 özeti; veritabanı sızsa bile
-- abonelik bağlantısı üretilemez. Yenilemek eski bağlantıyı geçersiz kılar (satır güncellenir).

-- Up Migration

CREATE TABLE calendar_feed_tokens (
  user_id       INTEGER     PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  token_hash    TEXT        NOT NULL UNIQUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ,
  CONSTRAINT calendar_feed_tokens_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$')
);

-- Down Migration

DROP TABLE calendar_feed_tokens;
