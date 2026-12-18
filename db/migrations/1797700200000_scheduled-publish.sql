-- Zamanlanmış yayın: eğitmen taslak ödev için ileri bir yayın zamanı belirler,
-- periyodik iş (api/src/notifications/cron.js) zamanı gelen ödevleri yayına alır.

-- Up Migration

-- NULL: zamanlanmış yayın yok. Yayına alınınca (elle ya da işle) temizlenir.
-- "Gelecekte olmalı" ve "teslim tarihinden önce olmalı" kuralları API'de denetlenir.
ALTER TABLE assignments ADD COLUMN scheduled_publish_at TIMESTAMPTZ;

ALTER TABLE assignments ADD CONSTRAINT assignments_scheduled_publish_draft_check
  CHECK (scheduled_publish_at IS NULL OR NOT is_published);

-- Periyodik işin "zamanı gelmiş taslaklar" sorgusu için
CREATE INDEX assignments_scheduled_publish_idx ON assignments (scheduled_publish_at)
  WHERE scheduled_publish_at IS NOT NULL AND NOT is_published;

-- Down Migration

DROP INDEX assignments_scheduled_publish_idx;
ALTER TABLE assignments DROP CONSTRAINT assignments_scheduled_publish_draft_check;
ALTER TABLE assignments DROP COLUMN scheduled_publish_at;
