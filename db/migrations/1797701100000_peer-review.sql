-- Akran değerlendirmesi (Canvas "Peer reviews" / Moodle "Workshop").
--
-- Eğitmen bireysel dosya ödevinde (grup ödevi ve quiz değil) akran değerlendirmesini açar:
-- öğrenci başına değerlendirme sayısı, anonimlik, değerlendirme son tarihi (teslim tarihinden
-- sonra) ve değerlendiricilerin ödevin rubriğini mi yoksa basit 1–5 puan + yorumu mu kullanacağı.
-- Teslim tarihi geçince (ya da eğitmen "Dağıt" deyince) teslim yapan her öğrenciye başka
-- öğrencilerin son teslimleri dengeli biçimde atanır (kendi teslimi asla).
--
-- Biçimlendiricidir: akran puanları nota ve ortalamaya girmez.

-- Up Migration

CREATE TABLE peer_review_settings (
  assignment_id       INTEGER     PRIMARY KEY REFERENCES assignments (id) ON DELETE CASCADE,
  reviews_per_student INTEGER     NOT NULL DEFAULT 2,
  anonymous           BOOLEAN     NOT NULL DEFAULT TRUE,
  review_due_at       TIMESTAMPTZ NOT NULL,
  use_rubric          BOOLEAN     NOT NULL DEFAULT FALSE,
  -- Son dağıtım zamanı; NULL ise henüz dağıtılmadı (teslim tarihi geçince otomatik dağıtılır)
  distributed_at      TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT peer_review_settings_reviews_check CHECK (reviews_per_student BETWEEN 1 AND 5)
);

CREATE TRIGGER peer_review_settings_set_updated_at
  BEFORE UPDATE ON peer_review_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE peer_review_assignments (
  id            INTEGER      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id INTEGER      NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  reviewer_id   INTEGER      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- Değerlendirilen teslim (dağıtım anındaki son sürüm)
  submission_id INTEGER      NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  -- NULL: değerlendirme henüz gönderilmedi
  submitted_at  TIMESTAMPTZ,
  -- Basit modda 1–5; rubrik modunda ölçüt puanlarının toplamı
  score         NUMERIC(8,2),
  comment       TEXT         NOT NULL DEFAULT '',
  -- Rubrik modunda: [{ "criterionId": 1, "points": 8, "comment": "" }, ...]
  rubric_scores JSONB,
  CONSTRAINT peer_review_assignments_reviewer_submission_key UNIQUE (reviewer_id, submission_id),
  CONSTRAINT peer_review_assignments_comment_check CHECK (char_length(comment) <= 2000),
  CONSTRAINT peer_review_assignments_score_check CHECK (score IS NULL OR score >= 0),
  CONSTRAINT peer_review_assignments_rubric_scores_check
    CHECK (rubric_scores IS NULL OR jsonb_typeof(rubric_scores) = 'array')
);

CREATE INDEX peer_review_assignments_assignment_idx ON peer_review_assignments (assignment_id, reviewer_id);
CREATE INDEX peer_review_assignments_submission_idx ON peer_review_assignments (submission_id);

-- Down Migration

DROP TABLE peer_review_assignments;
DROP TABLE peer_review_settings;
