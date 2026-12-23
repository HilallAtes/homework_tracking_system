-- Quiz / test (Teams Forms testleri, Moodle ve Canvas quizleri benzeri). Quiz, türü 'quiz' olan
-- bir ödevdir: yayın, teslim tarihi, ağırlık, atanan öğrenciler, ek süre, takvim ve zamanlanmış
-- yayın aynen kullanılır. Öğrenci denemeyi gönderince normal bir submissions satırı (dosyasız)
-- açılır ve objektif sorular otomatik puanlanarak grades satırına yazılır. Görünüm ve bildirim
-- kısıtları değişmez.

-- Up Migration

ALTER TABLE assignments ADD COLUMN kind TEXT NOT NULL DEFAULT 'file';
ALTER TABLE assignments ADD CONSTRAINT assignments_kind_check CHECK (kind IN ('file', 'quiz'));

-- Quiz ayarları (satır yoksa varsayılanlar geçerlidir)
CREATE TABLE quiz_settings (
  assignment_id        INTEGER     PRIMARY KEY REFERENCES assignments (id) ON DELETE CASCADE,
  -- NULL: süre sınırı yok (yalnızca ödevin teslim tarihi)
  time_limit_minutes   INTEGER     CHECK (time_limit_minutes IS NULL OR (time_limit_minutes > 0 AND time_limit_minutes <= 600)),
  max_attempts         INTEGER     NOT NULL DEFAULT 1 CHECK (max_attempts >= 1 AND max_attempts <= 10),
  shuffle_questions    BOOLEAN     NOT NULL DEFAULT FALSE,
  -- Not geri verildikten sonra öğrenciye doğru cevaplar gösterilsin mi
  show_correct_answers BOOLEAN     NOT NULL DEFAULT TRUE,
  -- Yalnızca objektif sorulardan oluşan quizde not otomatik geri verilir
  auto_return          BOOLEAN     NOT NULL DEFAULT TRUE,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE quiz_questions (
  id            INTEGER      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id INTEGER      NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  position      INTEGER      NOT NULL CHECK (position >= 1),
  type          TEXT         NOT NULL CHECK (type IN ('single', 'multiple', 'true_false', 'short_text')),
  prompt        TEXT         NOT NULL CHECK (btrim(prompt) <> '' AND char_length(prompt) <= 2000),
  -- Seçenek metinleri (single/multiple); diğer türlerde boş dizi
  options       JSONB        NOT NULL DEFAULT '[]'::jsonb,
  -- single: seçenek sırası, multiple: sıra dizisi, true_false: boolean, short_text: örnek cevap ya da null
  correct       JSONB,
  points        NUMERIC(6,2) NOT NULL CHECK (points > 0),
  CONSTRAINT quiz_questions_position_key UNIQUE (assignment_id, position)
);

CREATE TABLE quiz_attempts (
  id             INTEGER      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id  INTEGER      NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  student_id     INTEGER      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  attempt_no     INTEGER      NOT NULL CHECK (attempt_no >= 1),
  started_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  -- Süre sınırı ve ödevin kapanış zamanından erken olanı; sunucu bu zamandan sonra cevap kabul etmez
  expires_at     TIMESTAMPTZ  NOT NULL,
  submitted_at   TIMESTAMPTZ,
  -- Öğrenciye gösterilen soru sırası (soru kimlikleri)
  question_order JSONB        NOT NULL DEFAULT '[]'::jsonb,
  -- { "<soruId>": cevap }
  answers        JSONB        NOT NULL DEFAULT '{}'::jsonb,
  auto_points    NUMERIC(6,2),
  -- Açık uçlu sorulara eğitmenin verdiği puanlar: { "<soruId>": puan }
  manual_points  JSONB        NOT NULL DEFAULT '{}'::jsonb,
  -- Gönderilen denemenin teslim satırı (süresi dolup teslim edilemeyen denemede NULL)
  submission_id  INTEGER      UNIQUE REFERENCES submissions (id) ON DELETE SET NULL,
  updated_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT quiz_attempts_no_key UNIQUE (assignment_id, student_id, attempt_no)
);

-- Öğrencinin aynı quizde aynı anda tek açık denemesi olabilir
CREATE UNIQUE INDEX quiz_attempts_open_idx ON quiz_attempts (assignment_id, student_id) WHERE submitted_at IS NULL;

CREATE TRIGGER quiz_attempts_set_updated_at
  BEFORE UPDATE ON quiz_attempts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Down Migration

DROP TABLE quiz_attempts;
DROP TABLE quiz_questions;
DROP TABLE quiz_settings;
ALTER TABLE assignments DROP CONSTRAINT assignments_kind_check;
ALTER TABLE assignments DROP COLUMN kind;
