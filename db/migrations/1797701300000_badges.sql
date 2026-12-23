-- Rozetler (Moodle Badges / Teams-Classroom tarzı takdir): "Rozetler"
--
-- 1) badges: rozet tanımları.
--    - Sistem rozetleri: course_id NULL, code dolu (ör. 'early_bird'). Mevcut verilerden otomatik
--      hesaplanır (api/src/services/badges.js) ve öğrenciye ders başına bir kez verilir.
--    - Ders rozetleri: course_id dolu, code NULL. Eğitmen oluşturur ve öğrencilere elle verir.
-- 2) user_badges: verilen rozetler. Aynı rozet aynı öğrenciye aynı derste bir kez verilir
--    (NULLS NOT DISTINCT: course_id NULL olsa da tekrar eklenmez).
--
-- Rozetler notlara/ortalamaya etki etmez (student_course_average görünümüne dokunulmaz).

-- Up Migration

CREATE TABLE badges (
  id          INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- NULL: sistem rozeti
  course_id   INTEGER     REFERENCES courses (id) ON DELETE CASCADE,
  -- Yalnızca sistem rozetlerinde dolu
  code        TEXT,
  name        TEXT        NOT NULL,
  description TEXT        NOT NULL DEFAULT '',
  -- Arayüzdeki sabit lucide simge listesinden bir ad (ör. 'award', 'star')
  icon        TEXT        NOT NULL DEFAULT 'award',
  color       TEXT        NOT NULL DEFAULT 'indigo',
  created_by  INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT badges_code_key UNIQUE (code),
  CONSTRAINT badges_kind_check CHECK ((course_id IS NULL) = (code IS NOT NULL)),
  CONSTRAINT badges_name_check CHECK (btrim(name) <> '' AND char_length(name) <= 80),
  CONSTRAINT badges_description_check CHECK (char_length(description) <= 500),
  CONSTRAINT badges_icon_check CHECK (icon ~ '^[a-z][a-z0-9-]{0,39}$'),
  CONSTRAINT badges_color_check CHECK (color IN ('indigo', 'emerald', 'amber', 'rose', 'sky', 'violet', 'slate'))
);

CREATE INDEX badges_course_idx ON badges (course_id, id);

CREATE TRIGGER badges_set_updated_at
  BEFORE UPDATE ON badges
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE user_badges (
  id         INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  badge_id   INTEGER     NOT NULL REFERENCES badges (id) ON DELETE CASCADE,
  student_id INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- Rozetin kazanıldığı ders (sistem rozetlerinde de ders başına verilir)
  course_id  INTEGER     REFERENCES courses (id) ON DELETE CASCADE,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- NULL: sistem tarafından otomatik verildi
  awarded_by INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  note       TEXT        NOT NULL DEFAULT '',
  CONSTRAINT user_badges_badge_student_course_key UNIQUE NULLS NOT DISTINCT (badge_id, student_id, course_id),
  CONSTRAINT user_badges_note_check CHECK (char_length(note) <= 500)
);

CREATE INDEX user_badges_student_idx ON user_badges (student_id, awarded_at DESC);
CREATE INDEX user_badges_course_idx ON user_badges (course_id);

-- Sistem rozeti tanımları (ölçütler api/src/services/badges.js'tedir)
INSERT INTO badges (code, name, description, icon, color) VALUES
  ('early_bird', 'Erken Kuş', 'Bir derste en az 3 ödevi son tarihten en az 24 saat önce teslim etti.', 'sunrise', 'amber'),
  ('on_time', 'Zamanında', 'Bir dersin süresi dolan tüm ödevlerini zamanında teslim etti (en az 3 ödev).', 'clock', 'emerald'),
  ('full_marks', 'Tam Puan', 'Bir ödevden tam puan aldı.', 'star', 'violet'),
  ('regular_attendance', 'Düzenli Katılım', 'En az 5 ders oturumunda %90 ve üzeri katılım oranına ulaştı.', 'calendar-check', 'sky'),
  ('peer_helper', 'Akran Destekçisi', 'En az 3 akran değerlendirmesini tamamladı.', 'handshake', 'rose');

-- Yeni bildirim türü: badge_awarded (related_id → ders id'si ya da NULL)
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('assignment_published', 'grade_posted', 'deadline_reminder', 'announcement', 'material_posted',
                  'private_comment', 'badge_awarded'));

-- Down Migration

DELETE FROM notifications WHERE kind = 'badge_awarded';
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('assignment_published', 'grade_posted', 'deadline_reminder', 'announcement', 'material_posted',
                  'private_comment'));

DROP TABLE user_badges;
DROP TABLE badges;
