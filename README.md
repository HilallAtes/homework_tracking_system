# Homework Tracking System (CEN317 — Proje 32)

Eğitmenlerin ödev yükleyebildiği, öğrencilerin dosya teslim ettiği, notlandırma ve geri bildirim alabildiği web tabanlı akademik takip sistemi.

**Zorunlu şartlar:** dosya format/boyut kısıtı (sunucu tarafı), deadline sonrası teslimin otomatik engellenmesi, dinamik not ortalaması.

## Ekip ve iş bölümü

| Kişi | Katman | Klasörler | Etiket |
|---|---|---|---|
| Orkan Tuncer Atik ([@OrkanTuncerAtik](https://github.com/OrkanTuncerAtik)) | Frontend | `web/` | `frontend` |
| İsmail Atasoy ([@IsmailAtasoy](https://github.com/IsmailAtasoy)) | Backend | `api/src/routes`, `services`, `middleware`, `db/` | `backend` |
| Hilal Ateş ([@HilallAtes](https://github.com/HilallAtes)) | Entegrasyon / Sunucu | `api/src/files`, `api/src/notifications`, `nginx/`, `e2e/`, `docker-compose.yml`, `.github/workflows` | `entegrasyon` |

## Görevler

Her görev bir issue; her hafta bir milestone ([Hafta 1](../../milestone/1) … [Hafta 6](../../milestone/6)).

- Kendi görevlerin: [Issues](../../issues) → etikete göre filtrele (`frontend`, `backend`, `entegrasyon`)
- Zorunlu şartlar: [`zorunlu-şart`](../../issues?q=is%3Aissue+label%3Azorunlu-%C5%9Fart) etiketi
- PR açarken açıklamaya `Closes #12` yaz; PR birleşince issue otomatik kapanır.

Ayrıntılı iş bölümü: [docs/is-bolumu.pdf](docs/is-bolumu.pdf)

## Kurulum

Gerekenler: Docker, Node.js 20.

```bash
cp .env.example .env
docker compose up --build
```

API `http://localhost:3000/health` adresinde `{"status":"ok","db":"ok"}` dönmeli. Migration'lar ve seed, API başlarken otomatik çalışır.

API'yi Docker dışında geliştirmek için (veritabanı yine Docker'da):

```bash
docker compose up -d db
cd api && npm install && npm run migrate && npm run dev
```

### Seed hesapları

API her açılışta seed'i çalıştırır; hesaplar ve dersler her zaman aşağıdaki haline döner. Tüm hesapların şifresi **`gizli1234`** (`SEED_PASSWORD` ile değişir).

| Rol | E-posta | Ad | Dersler |
|---|---|---|---|
| Admin | `admin@ogr.edu.tr` | Sistem Yöneticisi | — |
| Eğitmen | `ayse.demir@ogr.edu.tr` | Dr. Ayşe Demir | CEN317'nin eğitmeni |
| Eğitmen | `mehmet.kaya@ogr.edu.tr` | Doç. Dr. Mehmet Kaya | CEN304'ün eğitmeni |
| Öğrenci | `ali.yilmaz@ogr.edu.tr` | Ali Yılmaz | CEN317, CEN304 |
| Öğrenci | `can.oz@ogr.edu.tr` | Can Öz | CEN317, CEN304 |
| Öğrenci | `zeynep.celik@ogr.edu.tr` | Zeynep Çelik | CEN317, CEN304 |
| Öğrenci | `elif.sahin@ogr.edu.tr` | Elif Şahin | CEN317 |
| Öğrenci | `burak.aydin@ogr.edu.tr` | Burak Aydın | CEN317 |

| Ders | Ad | Katılma kodu |
|---|---|---|
| CEN317 | Yazılım Mühendisliği | `K7M2QX9A` |
| CEN304 | Veritabanı Yönetim Sistemleri | `P4N8R3TW` |

Mimari, dosya hattı, bildirimler ve ortam değişkenleri: [docs/integration.md](docs/integration.md)

### Migration ve seed

| Komut (`api/` içinde) | Ne yapar |
|---|---|
| `npm run migrate:create -- users-tablosu` | `db/migrations/` altında yeni SQL migration dosyası açar |
| `npm run migrate` / `npm run migrate:down` | Migration'ları uygular / son migration'ı geri alır |
| `npm run seed` | `db/seed/01-*.js`, `02-*.js` … dosyalarını sırayla, tek transaction'da çalıştırır |
| `npm test` / `npm run lint` | Testler (veritabanı açık olmalı) / ESLint |

Migration dosyası `-- Up Migration` ve `-- Down Migration` bölümlerinden oluşur. Bir seed dosyası `module.exports = async (client) => { await client.query(...) }` biçimindedir.

## Çalışma kuralları

- `main` dalına doğrudan push atılmaz. Herkes kendi dalını açar: `fe/...`, `be/...`, `ops/...`
- İş bitince `main`'e PR açılır; repo sahibi (@HilallAtes) onaylayınca birleştirilir.
- Dal adı issue numarasını taşır: `be/10-auth-jwt`, `fe/8-login`, `ops/5-docker`
- Her PR'da CI (lint, migration, test, Docker kurulumu) çalışır; kırmızı PR birleştirilmez.
- API değişiklikleri önce `docs/api.md`'de yazılır, gruba haber verilir.

```bash
git checkout -b be/10-auth-jwt
git push -u origin be/10-auth-jwt
gh pr create --base main
```

## Kim ne yaptı

_Teslimden önce doldurulacak._
