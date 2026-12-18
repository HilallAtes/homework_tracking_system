-- Şifremi unuttum: tek kullanımlık, süreli sıfırlama bağlantıları.

-- Up Migration

-- Token'ın kendisi saklanmaz, yalnızca SHA-256 özeti; veritabanı sızsa bile bağlantı üretilemez.
CREATE TABLE password_reset_tokens (
  id          INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash  TEXT        NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT password_reset_tokens_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT password_reset_tokens_expiry_check CHECK (expires_at > created_at)
);

CREATE INDEX password_reset_tokens_user_idx ON password_reset_tokens (user_id, created_at DESC);

-- Şifre değişince bu andan önce verilmiş oturum token'ları (JWT) geçersiz sayılır.
ALTER TABLE users ADD COLUMN password_changed_at TIMESTAMPTZ;

-- Down Migration

ALTER TABLE users DROP COLUMN password_changed_at;
DROP TABLE password_reset_tokens;
