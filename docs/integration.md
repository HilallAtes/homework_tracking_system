# Entegrasyon ve Sunucu

Katmanların birbirine nasıl bağlandığı, dosyaların nerede durduğu, bildirimlerin nasıl üretildiği ve projenin nasıl çalıştırıldığı. Uçların ayrıntılı sözleşmesi [`api.md`](api.md)'de, iş bölümü [`is-bolumu.pdf`](is-bolumu.pdf)'te.

> Bu belge #47–#65 ve #56 merge edildikten sonraki durumu anlatır. Teslim ucu (#18) `checkDeadline` / `createSubmission` (#17) servisleriyle uygulamaya bağlıdır.

## Mimari

```mermaid
flowchart LR
    B[Tarayıcı<br/>React + Vite] -->|HTTPS| N

    subgraph docker[Docker Compose]
        N[web<br/>Nginx] -->|"/api/*, /health"| A[api<br/>Node 20 + Express]
        A --> D[(db<br/>PostgreSQL 16)]
        A --> S[[filestore volume<br/>/app/storage]]
        A -. saat başı .-> C((node-cron))
    end

    N -->|"/ (derlenmiş arayüz)"| B
    N -.-x|"/storage/* → 404"| S
```

| Servis | İmaj / kaynak | Port (geliştirme) | Kalıcı veri |
|---|---|---|---|
| `web` | `nginx/Dockerfile` (web/ derlenir + Nginx) | `8080` (`WEB_PORT`) | — |
| `api` | `api/Dockerfile` | `3000` (`API_PORT`) | `filestore` → `/app/storage` |
| `db` | `postgres:16-alpine` | `5432` (`DB_PORT`) | `dbdata` |

Yayın ortamında (`docker-compose.prod.yml`) yalnızca `web` dışarı açıktır (80 → 443 yönlendirme, 443 HTTPS); `api` ve `db` portları kapalıdır.

### Açılış sırası

1. `db` healthcheck'i (`pg_isready`) geçer.
2. `api` başlar: `npm run migrate` → `npm run seed` → `node src/index.js`. Seed tekrar çalıştırılabilir (`ON CONFLICT`), her açılışta hesapları ve dersleri aynı hale getirir. `/health` veritabanına ulaşınca `api` healthy olur.
3. `web` (Nginx) `api` healthy olunca başlar.

## Kim neyi çağırır

Katmanlar arası fonksiyonların imzaları [`api.md` → Katmanlar arası fonksiyonlar](api.md#katmanlar-arası-fonksiyonlar)'dadır.

| Çağıran | Çağrılan | Nerede |
|---|---|---|
| Teslim hattı (Üye 3) | `checkDeadline()` ×2, `createSubmission()` (Üye 2) | `api/src/files/submissions.js` |
| Yayınlama, not girme (Üye 2) | `notify()` (Üye 3) | `POST /assignments/:id/publish`, `PUT /submissions/:id/grade` |
| Hatırlatma işi (Üye 3) | `notify()` | `api/src/notifications/cron.js` |
| Dosya uçları (Üye 3) | `authenticate`, `requireEnrollment`, `requireCourseInstructor`, `AppError` (Üye 2) | `api/src/files/routes.js`, `submissions.js` |
| Arayüz (Üye 1) | Tüm uçlar, `/api` altında | `src/api/client.js` |

## Teslim yükleme hattı (zorunlu şart 1 + 2)

`POST /api/assignments/:id/submissions`

```mermaid
sequenceDiagram
    autonumber
    participant Ö as Öğrenci
    participant N as Nginx
    participant A as API
    participant D as PostgreSQL
    participant S as storage/

    Ö->>N: multipart (file)
    Note over N: gövde > 51 MB → 413 (JSON)
    N->>A: akış halinde (proxy_request_buffering off)
    A->>D: kayıtlı mı, ödev yayında mı, kurallar
    A->>D: checkDeadline (1.)
    Note over A: süre dolmuş → 403, dosya hiç okunmaz
    A->>S: multer → tmp/<uuid> (limit = ödevin max_file_size_bytes)
    Note over A: 413 / 400 EMPTY_FILE / 415 → tmp dosyası silinir
    A->>S: tmp/<uuid> → submissions/<uuid>, SHA-256
    A->>D: BEGIN
    A->>D: checkDeadline (2.)
    A->>D: createSubmission (sürüm = MAX + 1)
    A->>D: INSERT submission_files
    A->>D: COMMIT
    Note over A,S: herhangi bir adım hata verirse ROLLBACK + submissions/<uuid> silinir
    A-->>Ö: 201 { version, isLate, file }
```

Dosya doğrulaması (`api/src/files/validate.js`, `signatures.js`):

- Uzantı ödevin `allowed_extensions` listesinde olmalı.
- Dosyanın ilk baytları uzantısıyla uyuşmalı (PDF `%PDF-`, DOCX/ZIP `PK\x03\x04`, ...). Metin türleri NUL içermeyen geçerli UTF-8 olmalı.
- Boyut limiti yükleme sırasında multer'da uygulanır; aşılınca akış kesilir, yarım dosya silinir.

## Dosya deposu

```
storage/                     (Docker'da filestore volume'u, /app/storage)
├── tmp/<uuid>               doğrulanmayı bekleyen yükleme
├── submissions/<uuid>       → submission_files.stored_name
└── assignments/<uuid>       → assignment_files.stored_name
```

- Diskte yalnızca UUID ad kullanılır. Kullanıcının dosya adı yalnızca veritabanında (`original_name`) durur, indirmede `Content-Disposition`'a yazılır. `../` içeren adlar etkisizdir: `stored_name` kolonu `UUID` tipindedir, `pathOf()` da UUID olmayan adı reddeder.
- `storage/` hiçbir yerde statik olarak sunulmaz. Nginx konteynerinde volume yoktur, `/storage` yolları 404 döner. Dosyaya tek yol yetki kontrolü yapan uçlardır:

| Uç | İndirebilen |
|---|---|
| `GET /api/files/submissions/:fileId` | dosyanın sahibi öğrenci, dersin eğitmeni |
| `GET /api/files/assignments/:fileId` | dersin eğitmeni, derse kayıtlı öğrenci (ödev yayındaysa) |

- `submission_files` her teslim sürümü için tek satırdır (`UNIQUE (submission_id)`). Eski sürümlerin dosyaları silinmez.
- `scripts/backup.sh` storage'ı (`tmp/` hariç) veritabanı dökümüyle birlikte yedekler.

## Bildirimler

```mermaid
flowchart LR
    P[POST /assignments/:id/publish] -->|commit sonrası| NT[notify]
    G[PUT /submissions/:id/grade] -->|commit sonrası| NT
    CR[node-cron<br/>her saat başı] --> R[sendDeadlineReminders] --> NT
    CP[node-cron<br/>her dakika] --> SP[publishScheduledAssignments] --> NT
    NT --> T[(notifications)]
    T --> U["GET /api/notifications<br/>PATCH /:id/read, /read-all"]
```

| `kind` | Tetikleyen | Alıcı | `relatedId` |
|---|---|---|---|
| `assignment_published` | ödev yayınlanınca (elle ya da zamanlanmış yayın işiyle) | dersin tüm öğrencileri | ödev |
| `grade_posted` | not girilince / güncellenince | ilgili öğrenci | teslim |
| `deadline_reminder` | cron, teslime ≤ 24 saat kala | kayıtlı, aktif, teslim etmemiş öğrenciler | ödev |
| `announcement` | eğitmen derse duyuru paylaşınca | dersin tüm öğrencileri | ders |

- `notify()` asla hata fırlatmaz. Bildirim yazılamazsa ana işlem geri alınmaz, hata loglanır.
- `deadline_reminder` bir öğrenciye bir ödev için yalnızca bir kez gider (`notifications_deadline_reminder_once` indeksi).
- Hatırlatma ve zamanlanmış yayın işleri `CRON_ENABLED=false` ile birlikte kapatılır. Birden fazla API kopyası çalıştırılırsa yalnızca birinde açık bırakılmalıdır.
- Demo için saati beklemeden: `cd api && npm run cron:reminders -- 2026-11-01T21:00:00Z`

## Ortam değişkenleri

| Değişken | Kullanan | Varsayılan / not |
|---|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | db, api | `.env.example` |
| `DATABASE_URL` | api (Docker dışında) | Docker'da compose doldurur |
| `JWT_SECRET` | api | **yayında değiştirilmeli** |
| `STORAGE_DIR` | api | Docker'da `/app/storage` |
| `CRON_ENABLED` | api | `true` |
| `API_PORT`, `WEB_PORT`, `DB_PORT` | compose | `3000`, `8080`, `5432` |
| `SERVER_NAME` | web (yalnızca prod) | HTTPS sertifikasının alan adı |
| `LETSENCRYPT_DIR` | web, certbot (prod) | `/etc/letsencrypt` |
| `SEED_PASSWORD` | seed, e2e | `gizli1234` |

## Testler ve CI

| Katman | Araç | Nerede | CI job'ı |
|---|---|---|---|
| API | Jest + Supertest, gerçek PostgreSQL | `api/test/` | `api` |
| Arayüz | Vitest | `web/src/test/` | `web` |
| Kurulum | `docker compose up --wait` + curl | `.github/workflows/ci.yml` | `docker` |
| Uçtan uca | Playwright (Nginx üzerinden; `api` ve `ui` projeleri) | `e2e/` | `e2e` |

API testleri migration'ları uygulanmış bir veritabanı bekler. Test dosyaları kendi verilerini oluşturup siler (e-posta alanı ya da ders koduyla ayrılır).
