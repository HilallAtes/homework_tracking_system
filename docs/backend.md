# Backend dokümantasyonu (Üye 2)

API sözleşmesi [api.md](api.md) dosyasındadır; **api.md ile `is-bolumu.pdf` çelişirse api.md esastır.** Bu belge sözleşmeyi tekrar etmez; mimariyi, iki zorunlu şartın nasıl çözüldüğünü, veritabanı şemasını ve bilinen sınırlamaları anlatır. Dosya hattı ve bildirimler için bkz. [integration.md](integration.md).

## 1. Mimari ve klasörler

Node.js 20 · Express 5 · PostgreSQL 16 (`pg`, ORM yok) · `node-pg-migrate` · `zod` · `jsonwebtoken` · `bcrypt` · Jest + Supertest. Modül sistemi CommonJS.

```text
api/src/
  app.js            Express uygulaması: router'ları bağlar, errorHandler en sonda
  db.js             pg Pool (DATABASE_URL)
  errors.js         AppError(status, code, message, details)
  middleware/       authenticate, requireRole, requireCourseInstructor, requireEnrollment, validate, errorHandler
  routes/           auth, time, admin, courses, assignments, submissions, grades (Üye 2)
  services/         deadline, submissions, assignments, grades, average, reports (iş kuralları)
  files/            dosya yükleme/indirme hattı (Üye 3)
  notifications/    notify(), bildirim uçları, node-cron hatırlatması (Üye 3)
db/migrations/      SQL migration'ları (Up + Down)
db/seed/            tekrar çalıştırılabilir seed verisi
api/test/           Jest + Supertest (gerçek veritabanı)
```

**İstek akışı:** `authenticate` (JWT → kullanıcıyı DB'den okur, pasifse 401) → rol/sahiplik middleware'i → `validate` (zod; hatada `400 VALIDATION_ERROR` + `details`) → uç işleyicisi → hata olursa `AppError` fırlatılır, `errorHandler` ortak JSON biçimine çevirir (beklenmeyen hata `500 INTERNAL_ERROR`).

**Kurallar:**
- DB'de `snake_case`, API'de `camelCase`; dönüşüm API katmanında (`formatAssignment`, `formatGrade` …).
- Tüm zamanlar `TIMESTAMPTZ`/ISO 8601 UTC; süre kararları yalnızca **sunucu saatiyle** verilir (`now` parametresi sadece testlerde saati sabitler).
- Yetki: rol uymuyor ya da kaynak başkasına aitse `403`, kaynak yoksa `404`; öğrenci taslak ödevi göremez (`404`).
- Yeni router'lar `app.js`'de `errorHandler`'dan önce bağlanır; `/api/assignments` öneki dosya router'ıyla paylaşılır.
- NUMERIC kolonlar (puanlar) pg'den string gelir; API'de her zaman `number` döner.
- Bildirim (`notify`) transaction **commit edildikten sonra** çağrılır ve hata fırlatmaz.

## 2. Zorunlu şart 1 — Deadline kilidi

Teslim süresi kararı tek yerde verilir: `services/deadline.js` → `checkDeadline(db, assignmentId, studentId, now = new Date())`.

```mermaid
flowchart TD
  A[Teslim isteği] --> B{Ödev var ve yayında mı?}
  B -- hayır --> N[404 NOT_FOUND]
  B -- evet --> C["due = extensions.new_due_at varsa o, yoksa assignments.due_at"]
  C --> D{now <= due?}
  D -- evet --> OK1["allowed, isLate=false"]
  D -- hayır --> E{"latePolicy = penalty ve now <= due + lateWindowHours?"}
  E -- evet --> OK2["allowed, isLate=true"]
  E -- hayır --> X[403 DEADLINE_PASSED]
```

- **Önce ek süre:** öğrenciye özel `extensions` satırı varsa bitiş tarihi odur; geç teslim penceresi de bu tarihe göre hesaplanır. Dönüşteki `dueAt` etkin bitiş tarihidir.
- Karşılaştırmalar `Date` nesneleriyle yapılır (string değil); sınır dahildir (`now == due` kabul).
- Yükleme hattı (Üye 3) `checkDeadline`'ı **iki kez** çağırır: istek geldiğinde (dosya okunmadan) ve kayıt yazılmadan hemen önce — büyük dosya yüklenirken süre dolarsa kayıt yazılmaz.
- **Sürüm numarası:** `createSubmission(tx, { assignmentId, studentId, isLate })` transaction içinde `pg_advisory_xact_lock(assignmentId, studentId)` alır, ardından `COALESCE(MAX(version), 0) + 1` ile ekler. Aynı öğrencinin eşzamanlı iki yüklemesi kilitle sıraya girer; çakışma (UNIQUE ihlali) olmaz. Fonksiyon `BEGIN/COMMIT` yapmaz: dosya satırı (`submission_files`) ve diskteki dosya aynı transaction'ın kapsamındadır, hata olursa geri alınır.
- Testler (`api/test/deadline.test.js`, sabit saatli): teslime 1 sn kala kabul, 1 sn sonra 403, ek süreli öğrenci kabul, penalty penceresi içinde/dışında, taslak ve olmayan ödev 404, ardışık ve `Promise.all` ile eşzamanlı sürüm (1 ve 2).

## 3. Zorunlu şart 2 — Dinamik ortalama (VIEW)

Ortalama **hiçbir tabloda saklanmaz**; `student_course_average` görünümü her sorguda hesaplar.

**Formül** (ölçek 0–100):

```text
pct(ödev)  = (points − late_penalty_applied) / max_points × 100      -- öğrencinin SON sürümünün notu
counts     = not var  VEYA  missing_counts_as_zero
average    = ROUND( Σ(COALESCE(pct,0) × weight) / Σ(weight) , 2 )    -- yalnızca counts=true ödevler, yayındakiler
```

- Not yoksa ve ödevde `missing_counts_as_zero` açıksa `pct = 0` sayılır; kapalıysa ödev ortalamaya hiç girmez. Sayılacak ödev yoksa `average = NULL`.
- Yalnızca **yayındaki** ödevler ve her ödevde öğrencinin **en son teslim sürümü** (`LATERAL … ORDER BY version DESC LIMIT 1`) kullanılır; eski sürümün notu ortalamaya girmez.
- Ağırlıkların toplamı 100 olmak zorunda değildir (toplama bölünür).
- `services/average.js` tek kaynaktır: `getStudentAverage`, `getClassAverage` (ortalaması null olmayan öğrencilerin ortalamalarının ortalaması), `getCourseAverages` (stats dağılımı ve CSV), `getStudentItems` (`my-average` satırları).

**Neden saklanmıyor?** Not girilince/silinince, ağırlık değişince, yeni ödev yayınlanınca ya da yeni sürüm yüklenince saklanan bir ortalamanın güncellenmesi gerekirdi; her yazma yolunda güncellemeyi unutmak sessiz tutarsızlık üretir. Görünüm, kaynak veriden her istekte hesapladığı için "not 60 → 90 olunca ortalama aynı istekte değişir" garantisi kendiliğinden sağlanır (`api/test/average.test.js`). Bu ölçekte (ders başına onlarca öğrenci/ödev) hesap maliyeti ihmal edilebilir.

## 4. Tablolar

```mermaid
erDiagram
  users ||--o{ courses : "instructor_id (RESTRICT)"
  users ||--o{ enrollments : "student_id (CASCADE)"
  courses ||--o{ enrollments : "course_id (CASCADE)"
  courses ||--o{ assignments : "course_id (CASCADE)"
  assignments ||--o{ extensions : "assignment_id (CASCADE)"
  users ||--o{ extensions : "student_id (CASCADE)"
  assignments ||--o{ submissions : "assignment_id (RESTRICT)"
  users ||--o{ submissions : "student_id (RESTRICT)"
  submissions ||--o| grades : "submission_id (CASCADE, UNIQUE)"
  users ||--o{ grades : "graded_by (RESTRICT)"
  grades ||--o{ feedback : "grade_id (CASCADE)"
  users ||--o{ feedback : "author_id (RESTRICT)"
  assignments ||--o{ assignment_files : "assignment_id (CASCADE)"
  users ||--o{ assignment_files : "uploaded_by (RESTRICT)"
  submissions ||--o{ submission_files : "submission_id (CASCADE)"
  users ||--o{ notifications : "user_id (CASCADE)"

  users {
    int id PK
    text email UK "küçük harf"
    text full_name
    text password_hash
    text role "admin|instructor|student"
    bool is_active
    timestamptz created_at
    timestamptz updated_at
  }
  courses {
    int id PK
    text code
    text name
    text term
    int instructor_id FK
    text join_code UK
    timestamptz created_at
    timestamptz updated_at
  }
  enrollments {
    int id PK
    int course_id FK
    int student_id FK
    timestamptz enrolled_at
  }
  assignments {
    int id PK
    int course_id FK
    text title
    text description
    timestamptz due_at
    int weight
    int max_points
    text_array allowed_extensions
    int max_file_size_bytes
    text late_policy "closed|penalty"
    int late_window_hours
    int late_penalty_percent
    bool missing_counts_as_zero
    bool is_published
    timestamptz published_at
    timestamptz created_at
    timestamptz updated_at
  }
  extensions {
    int id PK
    int assignment_id FK
    int student_id FK
    timestamptz new_due_at
    timestamptz created_at
    timestamptz updated_at
  }
  submissions {
    int id PK
    int assignment_id FK
    int student_id FK
    int version "UNIQUE(assignment_id, student_id, version)"
    bool is_late
    timestamptz submitted_at
  }
  grades {
    int id PK
    int submission_id FK, UK
    numeric points
    numeric late_penalty_applied
    int graded_by FK
    timestamptz graded_at
    timestamptz created_at
    timestamptz updated_at
  }
  feedback {
    int id PK
    int grade_id FK
    int author_id FK
    text body "1-2000 karakter"
    timestamptz created_at
  }
  assignment_files {
    int id PK
    int assignment_id FK
    int uploaded_by FK
    uuid stored_name UK
    text original_name
    text ext
    int size_bytes
    text checksum_sha256
    timestamptz created_at
  }
  submission_files {
    int id PK
    int submission_id FK
    uuid stored_name UK
    text original_name
    text ext
    int size_bytes
    text checksum_sha256
    timestamptz created_at
  }
  notifications {
    int id PK
    int user_id FK
    text kind "assignment_published|grade_posted|deadline_reminder|announcement"
    text title
    int related_id
    bool is_read
    timestamptz read_at
    timestamptz created_at
  }
```

`student_course_average` bir tablo değil görünümdür (`course_id`, `student_id`, `average`; `enrollments` × yayındaki `assignments` üzerinden).

| Tablo | Not |
|---|---|
| `users` | E-posta küçük harf CHECK'i ve UNIQUE; hesap silinmez, `is_active=false` ile pasifleştirilir |
| `courses` | `join_code` 8 karakter, UNIQUE |
| `enrollments` | UNIQUE(course_id, student_id) |
| `assignments` | `late_policy`/pencere/ceza birleşik CHECK'leri DB'de de uygulanır; en fazla 50 MB |
| `extensions` | Öğrenci başına ödevde tek satır (UPSERT) |
| `submissions` | Sürümlenir; her yükleme yeni satır. Teslimi olan ödev silinemez (`ON DELETE RESTRICT` → `409 HAS_SUBMISSIONS`) |
| `grades` | Teslim başına tek not; `late_penalty_applied` not girilirken hesaplanıp yazılır; `updated_at` trigger ile güncellenir |
| `feedback` | Eğitmen ve öğrenci aynı not altında yazışır; `(grade_id, created_at)` indeksli |

Tüm migration'lar `-- Up Migration` ve `-- Down Migration` içerir; `main`'e girmiş bir migration dosyası değiştirilmez, değişiklik yeni migration ile yapılır.

## 5. Servis imzaları

| Fonksiyon | Dosya | Açıklama |
|---|---|---|
| `checkDeadline(db, assignmentId, studentId, now = new Date())` | `services/deadline.js` | `{ allowed, isLate, dueAt }` ya da `AppError` 403 `DEADLINE_PASSED` / 404 `NOT_FOUND` |
| `createSubmission(tx, { assignmentId, studentId, isLate })` | `services/submissions.js` | `{ id, version, isLate, submittedAt }`; transaction'ı çağıran açar/kapatır |
| `getStudentAverage(db, courseId, studentId)` | `services/average.js` | `number \| null` |
| `getClassAverage(db, courseId)` | `services/average.js` | `number \| null` |
| `getCourseAverages(db, courseId)` | `services/average.js` | `[{ studentId, fullName, email, average }]`, ada göre sıralı |
| `getStudentItems(db, courseId, studentId)` | `services/average.js` | `my-average` satırları |
| `getCourseStats(db, courseId, now)` / `buildGradebookCsv(db, courseId)` | `services/reports.js` | `stats` gövdesi / CSV metni |
| `formatAssignment`, `formatStudentAssignment`, `formatGrade`, `formatFeedback` | `services/assignments.js`, `services/grades.js` | satır → API nesnesi |
| `notify(userIds, kind, title, relatedId)` | `notifications/notify.js` (Üye 3) | commit sonrası çağrılır, hata fırlatmaz |

`db`/`tx`: `query(text, params)` metodu olan herhangi bir `pg` nesnesi (`pool` ya da transaction client'ı).

**Notlandırma kuralı:** `PUT /api/submissions/:id/grade` yalnızca öğrencinin **son sürümüne** not girer (`409 NOT_LATEST_VERSION`). Teslim geçse `late_penalty_applied = ROUND(points × latePenaltyPercent / 100, 2)`, değilse 0; `finalPoints = points − late_penalty_applied`. Ceza not girildiği anda yazılır; sonradan ödevin geç politikası değişirse mevcut notlar yeniden hesaplanmaz.

## 6. Testleri çalıştırma

Testler **gerçek veritabanı** ister; Docker ile PostgreSQL açıp migration'ları uygulayın. `.env` shell'e yüklenmeden `npm run migrate` `DATABASE_URL`'i bulamaz.

```bash
docker compose up -d db
cd api
npm ci
set -a; . ../.env; set +a      # DATABASE_URL, JWT_SECRET ...
npm run migrate && npm run seed
npm run lint && npm test       # jest --runInBand
```

Her test kendi kurs/ödev/kullanıcılarını oluşturur ve seed verisini bozmaz; dosya sonunda kendi e-posta alan adıyla (`@xxx-test.local`) kayıtları siler. Saat gerektiren testler `now` parametresiyle sabitlenir. Her uç için en az bir mutlu yol ve iki hata durumu test edilir; `security.test.js` başkasının kaynağına erişimi ve şifre alanlarının hiçbir yanıtta yer almadığını doğrular.

## 7. Bilinen sınırlamalar

- **Ödev silinince yönerge dosyaları diskte kalır:** `DELETE /api/assignments/:id` ödev satırını (ve `assignment_files` satırlarını `CASCADE` ile) siler, ancak `storage/` altındaki fiziksel yönerge dosyalarını silmez (dosya deposu Üye 3'tedir); artık dosyalar için temizlik betiği yoktur.
- **Teslim yükleme ucu** (`POST /api/assignments/:id/submissions`, #18/#56) `checkDeadline` ve `createSubmission`'ı kullanır; `src/files/submissions.js`'te, `app.js`'de bağlıdır.
- **Geç cezası notlama anında sabitlenir:** ödevin politikası sonradan değişirse mevcut notlar yeniden hesaplanmaz; eğitmen notu yeniden girerek güncelleyebilir.
- **PATCH ile politika değişimi:** `latePolicy`, `lateWindowHours`, `latePenaltyPercent` mevcut + gönderilen değerlerle birlikte doğrulanır; `penalty → closed` için aynı istekte pencere ve ceza da `0` gönderilmelidir.
- **`stats` sınıf ortalaması** öğrencilerin (2 ondalığa yuvarlanmış) ortalamalarının ortalamasıdır; ağırlıklı toplam değildir.
- **Liste uçlarında sayfalama yoktur** (yalnızca `GET /api/admin/users` ve bildirimler sayfalanır); ders başına öğrenci/ödev sayısı küçük varsayılmıştır.
- Ortalama her istekte hesaplandığı için çok büyük derslerde `GET /courses/:id/stats` ve CSV maliyeti artar; gerekirse materialized view düşünülebilir (şu an gerekmiyor).
