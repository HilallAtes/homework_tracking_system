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

- Uygulama (Nginx: arayüz + `/api`): `http://localhost:8080`
- API doğrudan: `http://localhost:3000/health` → `{"status":"ok","db":"ok"}`

Migration'lar ve seed, API başlarken otomatik çalışır. Portlar `.env`'deki `WEB_PORT` / `API_PORT` ile değişir.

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

Her derste üç demo ödevi vardır: biri teslim tarihi geçmiş, biri açık, biri taslak. CEN317'nin geçmiş ödevinde (Ödev 1) Elif Şahin'e ek süre tanınmıştır. Ödevler yalnızca ilk açılışta oluşturulur; sonraki açılışlarda tarihleri ve teslimler sıfırlanmaz. Teslim ve not seed'lenmez, demoda arayüzden yapılır.

Mimari, dosya hattı, bildirimler ve ortam değişkenleri: [docs/integration.md](docs/integration.md)

Backend (şema diyagramı, deadline kilidi, dinamik ortalama, testler): [docs/backend.md](docs/backend.md)

Boş makinede kurulum provası ve yayına alma kontrol listesi: [docs/yayin-ve-kurulum-provasi.md](docs/yayin-ve-kurulum-provasi.md) · Sunum akışı: [docs/sunum.md](docs/sunum.md)

Frontend (ekranlar, rol bazlı rotalar, geliştirme ve testler, ekran görüntüleri): [docs/frontend.md](docs/frontend.md)

### Migration ve seed

| Komut (`api/` içinde) | Ne yapar |
|---|---|
| `npm run migrate:create -- users-tablosu` | `db/migrations/` altında yeni SQL migration dosyası açar |
| `npm run migrate` / `npm run migrate:down` | Migration'ları uygular / son migration'ı geri alır |
| `npm run seed` | `db/seed/01-*.js`, `02-*.js` … dosyalarını sırayla, tek transaction'da çalıştırır |
| `npm test` / `npm run lint` | Testler (veritabanı açık olmalı) / ESLint |

Migration dosyası `-- Up Migration` ve `-- Down Migration` bölümlerinden oluşur. Bir seed dosyası `module.exports = async (client) => { await client.query(...) }` biçimindedir.

## Sunucuya yayına alma

Gerekenler: Docker kurulu bir Linux sunucu (VPS / okul sunucusu), sunucuya yönlenmiş bir alan adı, açık 80 ve 443 portları.

Yayın ortamında `docker-compose.prod.yml` devreye girer: Nginx 80/443'ü dinler ve HTTPS'e yönlendirir, API ve veritabanı dışarı açılmaz, konteynerler yeniden başlatılınca kendiliğinden kalkar.

```bash
git clone https://github.com/HilallAtes/homework_tracking_system.git /srv/odev-takip
cd /srv/odev-takip
cp .env.example .env
# .env: POSTGRES_PASSWORD ve JWT_SECRET'i değiştirin, SERVER_NAME=odev.ornek.edu.tr ekleyin
```

E-posta (şifremi unuttum ve teslim hatırlatması) için `.env`'de `APP_URL=https://odev.ornek.edu.tr` ve SMTP bilgilerini (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`) doldurun. `SMTP_HOST` boş kalırsa uygulama çalışır ama e-posta gitmez; içerik `docker compose logs api` çıktısına yazılır. Ayrıntı: [docs/api.md › E-posta gönderimi](docs/api.md#e-posta-gönderimi).

İlk sertifika (80 portu boşken, bir kez):

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml run --rm -p 80:80 certbot certonly --standalone -d odev.ornek.edu.tr -m eposta@ornek.edu.tr --agree-tos
```

Uygulamayı başlatma:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Sertifika yenileme (crontab'a haftalık eklenebilir; Nginx yeni sertifikayı yeniden yüklemeyle alır):

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml run --rm certbot renew --webroot -w /var/www/certbot && docker compose exec web nginx -s reload
```

### Yedekleme

`scripts/backup.sh` veritabanı dökümünü (`pg_dump`) ve yüklenen dosyaları (`storage` volume'u, `tmp/` hariç) `backups/<tarih>/` altına alır, bütünlüğünü kontrol eder ve en yeni 7 yedeği tutar (`KEEP=14` ile değişir). Geri yükleme `scripts/restore.sh backups/<tarih>` ile yapılır (onay ister, mevcut verinin üzerine yazar).

Yayın ortamında `COMPOSE` değişkeniyle prod dosyası da verilmeli; günlük yedek için crontab:

```
0 3 * * * cd /srv/odev-takip && COMPOSE="docker compose -f docker-compose.yml -f docker-compose.prod.yml" scripts/backup.sh >> backups/backup.log 2>&1
```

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

Ayrıntı her issue'da ve kapatan PR'da. Zorunlu şartların her biri en az iki kişinin işiyle gösterilir.

**Orkan Tuncer Atik — Frontend** (`web/`, `frontend` etiketi)
- Vite + React iskeleti, router ve rol bazlı uygulama kabuğu (#2)
- Ortak bileşenler ve mock API katmanı, Axios istemcisi (#3)
- Giriş/kayıt ekranları, AuthContext ve korumalı rotalar (#8)
- Ders ekranları ve admin kullanıcı yönetimi (#9)
- Ödev oluşturma/düzenleme formu (#14)
- Ödev detayı: sunucu saatine hizalı geri sayım ve dosya yükleme bileşeni (#15, zorunlu şart 1 ve 2'nin arayüzü)
- Notlandırma ekranı ve ek süre modalı (#20)
- Teslim geçmişi ve bildirim merkezi (#21)
- Öğrenci karnesi ve eğitmen panosu (#26, zorunlu şart 3'ün arayüzü)
- Mobil uyum ve bileşen testleri (#27), [docs/frontend.md](docs/frontend.md) (#32)

**İsmail Atasoy — Backend** (`api/src/routes`, `services`, `middleware`, `db/`, `backend` etiketi)
- Şema: users, courses, enrollments, assignments, extensions, submissions, grades, feedback (#4, #16, #17, #22)
- Auth: kayıt, giriş, JWT ve yetki middleware'leri (#10)
- Ders ve admin uçları, errorHandler, seed verisi (#11)
- Ödev CRUD, yayınlama ve ek süre uçları (#16)
- Deadline kilidi: `checkDeadline` ve `createSubmission` (#17, **zorunlu şart 2**)
- Notlandırma, geç cezası ve geri bildirim (#22)
- Dinamik ortalama: `student_course_average` VIEW'i ve averageService (#23, **zorunlu şart 3**)
- Rapor uçları ve CSV (#28), API testleri (#29), [docs/backend.md](docs/backend.md) (#33)

**Hilal Ateş — Entegrasyon / Sunucu** (`api/src/files`, `api/src/notifications`, `nginx/`, `e2e/`, `docker-compose.yml`, `.github/`, `entegrasyon` etiketi)
- Depo kurulumu, Docker Compose, migration altyapısı, CI (#5, #6, #7)
- Dosya hattı: Multer, `storage/`, dosya tabloları (#12)
- Dosya format ve boyut doğrulaması, imza kontrolü (#13, **zorunlu şart 1**)
- Teslim yükleme hattı: deadline çift kontrolü ve transaction (#18)
- Güvenli indirme ve yönerge dosyaları (#19)
- Bildirimler ve teslime 24 saat kala hatırlatma (#24, #25)
- Nginx, HTTPS ve yedekleme betiği (#30)
- Playwright uçtan uca senaryoları (#31)
- [docs/integration.md](docs/integration.md), kurulum provası ve README (#34)

**Ortak:** API sözleşmesi [docs/api.md](docs/api.md) (#1), sunum provası (#35).
