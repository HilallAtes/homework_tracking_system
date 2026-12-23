# API Sözleşmesi

1. hafta sonunda üç kişi birlikte doldurur. Her uç için: yol, metot, rol, istek gövdesi, yanıt gövdesi, hata kodları.

Ortak hata biçimi:

```json
{ "error": { "code": "FILE_TOO_LARGE", "message": "..." } }
```

> Bu sözleşme üç kişinin onayıyla kesinleşir; bundan sonraki değişiklikler gruba haber verilerek, PR ile yapılır.

## İçindekiler

- [Genel kurallar](#genel-kurallar)
- [Hata kodları](#hata-kodları)
- [Kimlik doğrulama](#kimlik-doğrulama)
- [Sunucu saati](#sunucu-saati)
- [Admin — kullanıcılar](#admin--kullanıcılar)
- [Dersler](#dersler)
- [Ödevler](#ödevler)
- [Ek süre](#ek-süre)
- [Muaf tutma](#muaf-tutma)
- [Özel yorumlar](#özel-yorumlar)
- [Akran değerlendirmesi](#akran-değerlendirmesi)
- [Grup ödevleri](#grup-ödevleri)
- [Teslimler](#teslimler)
- [Rubrik (dereceli puanlama anahtarı)](#rubrik-dereceli-puanlama-anahtarı)
- [Quiz (test)](#quiz-test)
- [Notlar ve geri bildirim](#notlar-ve-geri-bildirim)
- [Raporlar](#raporlar)
- [Duyurular](#duyurular)
- [Materyaller ve konular](#materyaller-ve-konular)
- [Yoklama](#yoklama)
- [Takvim ve iCalendar aboneliği](#takvim-ve-icalendar-aboneliği)
- [Dosyalar ve bildirimler (Üye 3)](#dosyalar-ve-bildirimler-üye-3)
- [Dosya yükleme hata kodları (#13)](#dosya-yükleme-hata-kodları-13)
- [Katmanlar arası fonksiyonlar](#katmanlar-arası-fonksiyonlar)

## Genel kurallar

- Tüm uçlar `/api` altındadır (sağlık kontrolü hariç: `GET /health`). İstek ve yanıt gövdeleri JSON'dur; dosya yükleme uçları `multipart/form-data` kullanır.
- **Kimlik:** Giriş gerektiren her istekte `Authorization: Bearer <token>` başlığı gönderilir. Token yoksa, geçersizse ya da süresi dolmuşsa `401 UNAUTHORIZED` döner; arayüz bu durumda oturumu kapatıp girişe yönlendirir.
- **Alan adları:** JSON'da `camelCase` kullanılır (`dueAt`, `isLate`, `maxFileSizeBytes`). Veritabanındaki `snake_case` kolonlar API katmanında çevrilir.
- **Zaman:** Tüm tarih alanları UTC ve ISO 8601 biçimindedir (`"2026-11-02T20:59:00.000Z"`). Yerel saate çeviri yalnızca arayüzde yapılır. Deadline kararı her zaman sunucu saatiyle verilir; istemciden gelen zaman bilgisi kullanılmaz.
- **Kimlikler:** Tüm `id` alanları tam sayıdır. Yoldaki `:id` sayı değilse `400 VALIDATION_ERROR` döner.
- **Yetki:** Her uç rolü ve kaynak sahipliğini kendisi kontrol eder. Rol uymuyorsa ya da kaynak başka bir derse/öğrenciye aitse `403 FORBIDDEN`, kaynak hiç yoksa `404 NOT_FOUND` döner. Öğrenci yayında olmayan ödevi ve seçili öğrencilere atanmış olup kendisine atanmamış ödevi göremez; ona `404` döner (bkz. [Atanan öğrenciler](#atanan-öğrenciler)).
- **Şifreler:** `password` / `passwordHash` hiçbir yanıtta yer almaz.
- **Başarılı yanıtlar:** Oluşturma `201`, silme `204` (gövdesiz), diğerleri `200` döner.
- **Sayfalama** (yalnızca belirtilen uçlarda): `?page=1&pageSize=20` (en fazla 100). Yanıt:

  ```json
  { "items": [], "page": 1, "pageSize": 20, "total": 0 }
  ```

### Ortak nesneler

Aşağıdaki biçimler uçlarda tekrar tekrar kullanılır.

**User**

```json
{
  "id": 7,
  "email": "ali.yilmaz@ogr.edu.tr",
  "fullName": "Ali Yılmaz",
  "role": "student",
  "isActive": true,
  "createdAt": "2026-10-20T09:00:00.000Z"
}
```

`role` ∈ `admin`, `instructor`, `student`. E-posta her zaman küçük harfle saklanır ve döner.

**Course**

```json
{
  "id": 3,
  "code": "CEN317",
  "name": "Yazılım Mühendisliği",
  "term": "2026 Güz",
  "instructor": { "id": 2, "fullName": "Dr. Ayşe Demir" },
  "joinCode": "K7M2QX9A",
  "studentCount": 42,
  "createdAt": "2026-10-20T09:00:00.000Z"
}
```

`joinCode` yalnızca dersin eğitmenine ve admine döner; öğrenciye dönen nesnede bu alan yoktur.

**Assignment**

```json
{
  "id": 12,
  "courseId": 3,
  "kind": "file",
  "title": "Ödev 1 — Gereksinim Analizi",
  "description": "SRS belgesini hazırlayın.",
  "dueAt": "2026-11-02T20:59:00.000Z",
  "weight": 20,
  "maxPoints": 100,
  "allowedExtensions": ["pdf", "docx"],
  "maxFileSizeBytes": 10485760,
  "latePolicy": "penalty",
  "lateWindowHours": 24,
  "latePenaltyPercent": 10,
  "missingCountsAsZero": true,
  "isGroup": false,
  "isPublished": true,
  "publishedAt": "2026-10-25T08:00:00.000Z",
  "scheduledPublishAt": null,
  "assigneeIds": null,
  "assignedTo": { "type": "all", "count": null },
  "topicId": null,
  "createdAt": "2026-10-24T15:00:00.000Z",
  "updatedAt": "2026-10-25T08:00:00.000Z"
}
```

| Alan | Kural |
|---|---|
| `kind` | `file` (dosya teslimi, varsayılan) ya da `quiz` ([Quiz](#quiz-test)); yalnızca taslak ve teslimsiz ödevde değişir |
| `title` | Boş olamaz, en fazla 200 karakter |
| `description` | İsteğe bağlı, varsayılan `""` |
| `dueAt` | Oluştururken ve değiştirirken gelecekte olmalı |
| `weight` | `> 0`. Ortalama ağırlıkların toplamına bölündüğü için toplamın 100 olması zorunlu değildir |
| `maxPoints` | `> 0`, varsayılan `100` |
| `allowedExtensions` | En az bir uzantı; noktasız ve küçük harf (`"pdf"`) |
| `maxFileSizeBytes` | `> 0`, en fazla 50 MB (`52428800`, Nginx gövde limiti) |
| `latePolicy` | `closed` (süre geçince teslim kapanır) veya `penalty` (pencere içinde geç teslim kabul edilir) |
| `lateWindowHours` | `latePolicy = penalty` ise `> 0`; `closed` ise `0` |
| `latePenaltyPercent` | `0–100`; geç teslimin puanından düşülecek yüzde. `closed` ise `0` |
| `missingCountsAsZero` | `true` ise notlanmamış/teslim edilmemiş ödev ortalamada 0 sayılır, `false` ise ortalamaya girmez |
| `scheduledPublishAt` | Zamanlanmış yayın (isteğe bağlı, varsayılan `null`). Yalnızca taslakta verilebilir; gelecekte ve `dueAt`'ten önce olmalı. `null` zamanlamayı kaldırır. Ödev yayına alınınca (elle ya da işle) `null` olur. **Yalnızca eğitmene döner**; öğrenciye dönen nesnede bu alan yoktur |
| `assigneeIds` | Ödevin atandığı öğrenciler (isteğe bağlı, varsayılan `null`). `null` ya da `[]`: dersin tüm öğrencileri. Her kimlik derse kayıtlı bir öğrenci olmalıdır (değilse `400`, `path: "assigneeIds"`); tekrarlar tekilleştirilir, en fazla 1000. Yanıtta artan sıralı liste ya da `null`. **Yalnızca eğitmene döner** |
| `isGroup` | Grup ödevi (isteğe bağlı, varsayılan `false`). `true` ise teslim ve not gruba aittir; bkz. [Grup ödevleri](#grup-ödevleri). Teslim almış ödevde değiştirilemez (`409 HAS_SUBMISSIONS`); `false` yapılınca gruplar silinir. Kopyalamada ayar kopyalanır, gruplar kopyalanmaz |
| `assignedTo` | Yalnızca yanıtta, yalnızca eğitmene: `{ "type": "all", "count": null }` ya da `{ "type": "students", "count": 3 }` |
| `topicId` | Ödevin gruplandığı ders konusu ([Materyaller ve konular](#materyaller-ve-konular)); isteğe bağlı, varsayılan `null`. Aynı dersin konusu olmalı (değilse `400`, `path: "topicId"`). Konu silinince `null` olur. Kopyalamada aktarılmaz |

#### Atanan öğrenciler

Ödev yalnızca seçili öğrencilere atanabilir (`assigneeIds`; veritabanında `assignment_assignees`, satır yoksa tüm sınıf). Atanmamış öğrenci için ödev yok sayılır:

- ders ödev listesinde görünmez; `GET /api/assignments/:id`, rubrik, yönerge dosyası, `my-submissions` ve teslim yükleme `404 NOT_FOUND` döner (taslak ödevle aynı)
- yayın bildirimi (elle ve zamanlanmış) ve teslim hatırlatması yalnızca atanan öğrencilere gider; yayındaki ödeve sonradan eklenen öğrencilere de `assignment_published` bildirimi gider
- öğrenci ortalamasında (`student_course_average` görünümü, `my-average`) eksik/0 sayılmaz
- eğitmenin teslim listesi, not istatistikleri, benzerlik raporu, ders istatistikleri (`assignedCount`, `missingCount`, `submissionRate`, `missingSubmissions`) ve not çizelgesi yalnızca atanan öğrencileri sayar
- ek süre yalnızca atanan öğrenciye verilebilir (`400`, `path: "studentId"`)

SQL'de koşul `is_assigned_to(assignment_id, student_id)` fonksiyonuyla yazılır.

**SubmissionFile** (Üye 3'ün `submission_files` tablosundan)

```json
{ "id": 55, "originalName": "odev1.pdf", "sizeBytes": 482113 }
```

**Grade**

```json
{
  "id": 31,
  "submissionId": 88,
  "points": 80,
  "latePenaltyApplied": 8,
  "finalPoints": 72,
  "gradedBy": { "id": 2, "fullName": "Dr. Ayşe Demir" },
  "gradedAt": "2026-11-05T10:00:00.000Z",
  "returnedAt": "2026-11-05T10:05:00.000Z",
  "updatedAt": "2026-11-05T10:00:00.000Z"
}
```

`returnedAt`: not öğrenciye geri verildiyse zamanı, **taslaksa `null`** (bkz. [Notları geri verme](#notları-geri-verme)). Öğrenciye dönen Grade nesneleri her zaman geri verilmiş nottur.

`latePenaltyApplied` puan cinsindendir ve not girilirken hesaplanır: teslim geçse `points × latePenaltyPercent / 100`, değilse `0`. `finalPoints = points − latePenaltyApplied`.

`PUT /api/submissions/:id/grade`, `GET /api/assignments/:id/submissions` ve `GET /api/assignments/:id/my-submissions` yanıtlarındaki Grade nesnesinde ayrıca `rubricScores` dizisi bulunur: not rubrikle girildiyse ölçüt sırasıyla `[{ "criterionId": 5, "points": 40, "comment": "..." }]`, değilse `[]`. Ayrıntı: [Rubrik](#rubrik-dereceli-puanlama-anahtarı).

## Hata kodları

Tüm hatalar `AppError(status, code, message)` ile fırlatılır ve `errorHandler` tarafından ortak biçime çevrilir. Arayüz kullanıcıya göstereceği metni `error.code` değerine göre seçer; `message` Türkçedir ve doğrudan gösterilebilir.

`VALIDATION_ERROR` yanıtlarında hangi alanın hatalı olduğu `details` alanında gelir (form alanlarının altında göstermek için):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Gönderilen bilgiler geçersiz",
    "details": [{ "path": "dueAt", "message": "Teslim tarihi gelecekte olmalı" }]
  }
}
```

| Durum | `error.code` | Ne zaman |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Gövde, sorgu parametresi ya da yol parametresi şemaya uymuyor |
| 401 | `UNAUTHORIZED` | Token yok, geçersiz, süresi dolmuş ya da hesap pasifleştirilmiş |
| 400 | `INVALID_RESET_TOKEN` | Şifre sıfırlama bağlantısı geçersiz, kullanılmış ya da süresi dolmuş |
| 401 | `INVALID_CREDENTIALS` | Girişte e-posta veya şifre yanlış (hangisinin yanlış olduğu söylenmez) |
| 403 | `ACCOUNT_DISABLED` | Pasif hesapla giriş denendi |
| 403 | `FORBIDDEN` | Rol uymuyor ya da kaynak başkasına ait |
| 403 | `DEADLINE_PASSED` | Teslim süresi (ek süre ve geç teslim penceresi dahil) dolmuş |
| 404 | `NOT_FOUND` | Kaynak yok (öğrenci için yayında olmayan ödev de dahil) |
| 404 | `INVALID_JOIN_CODE` | Katılma koduna ait ders yok |
| 409 | `EMAIL_TAKEN` | Bu e-postayla kayıtlı bir hesap var |
| 409 | `ALREADY_ENROLLED` | Öğrenci bu derse zaten kayıtlı |
| 409 | `ALREADY_PUBLISHED` | Ödev zaten yayında |
| 409 | `HAS_SUBMISSIONS` | Teslim almış ödev silinemez |
| 409 | `FILE_MISSING` | Ödev kopyalanırken kaynak yönerge dosyası depoda bulunamadı |
| 409 | `NOT_LATEST_VERSION` | Not yalnızca öğrencinin son teslim sürümüne girilebilir / geri verilebilir |
| 409 | `NOT_GRADED` | Geri verilecek not yok: teslim henüz notlanmadı |
| 409 | `RUBRIC_IN_USE` | Rubrikle not girilmiş; rubrik artık değiştirilemez |
| 409 | `QUIZ_ASSIGNMENT` | Quize dosya teslim edilemez (deneme uçları kullanılır) |
| 409 | `NOT_A_QUIZ` | Quiz uçları dosya ödevinde kullanıldı |
| 409 | `QUIZ_IN_USE` | Quiz denemeleri başladı; sorular değiştirilemez |
| 409 | `QUIZ_EMPTY` | Quizde soru yok |
| 409 | `MAX_ATTEMPTS` | Quiz deneme hakkı doldu |
| 409 | `ATTEMPT_SUBMITTED` | Quiz denemesi zaten gönderildi |
| 409 | `ATTEMPT_EXPIRED` | Quiz denemesinin süresi doldu (cevap kaydedilemez) |
| 409 | `NOT_SUBMITTED` | Gönderilmemiş quiz denemesi puanlanamaz |
| 409 | `CANNOT_MODIFY_SELF` | Admin kendi rolünü değiştiremez / kendini pasifleştiremez |
| 409 | `NO_GROUP` | Grup ödevinde öğrenci henüz bir gruba eklenmemiş; teslim yapamaz |
| 409 | `NOT_GROUP_ASSIGNMENT` | Grup işlemi bireysel ödevde denendi |
| 409 | `ALREADY_IN_GROUP` | Öğrenci bu ödevde zaten başka bir grupta |
| 409 | `GROUP_NAME_TAKEN` | Ödevde aynı adda grup var |
| 409 | `GROUP_HAS_SUBMISSIONS` | Teslim yapmış grup silinemez / gruplar yeniden dağıtılamaz |
| 409 | `NO_UNGROUPED_STUDENTS` | Rastgele grup oluşturmak için grupsuz öğrenci yok |
| 409 | `CONFLICT` | Diğer çakışmalar (eşzamanlı istek vb.) |
| 400 / 413 / 415 | `FILE_*`, `EMPTY_FILE`, ... | Dosya yükleme hataları — [aşağıdaki tablo](#dosya-yükleme-hata-kodları-13) |
| 500 | `INTERNAL_ERROR` | Beklenmeyen hata; ayrıntı yanıtta değil sunucu loglarında |

## Kimlik doğrulama

Token bir JWT'dir; içinde `sub` (kullanıcı id), `role`, `iat` ve `exp` bulunur. Süresi 8 saattir (`JWT_EXPIRES_IN`). Rol değişikliği ya da pasifleştirme, `authenticate` kullanıcıyı her istekte veritabanından okuduğu için hemen geçerli olur. Şifre "şifremi unuttum" ile değiştirilince, değişiklikten önce verilmiş token'lar `401 UNAUTHORIZED` alır.

### `POST /api/auth/register` — herkes

Yalnızca öğrenci hesabı açar; eğitmen rolünü admin atar. Gövdede `role` gönderilse bile yok sayılır.

İstek:

```json
{ "email": "Ali.Yilmaz@ogr.edu.tr", "password": "gizli1234", "fullName": "Ali Yılmaz" }
```

- `email`: geçerli e-posta, küçük harfe çevrilip saklanır
- `password`: en az 8 karakter
- `fullName`: boş olamaz, en fazla 100 karakter

Yanıt `201` — kayıt olan kullanıcı doğrudan oturum açmış olur:

```json
{ "token": "eyJhbGciOi...", "expiresAt": "2026-10-25T17:00:00.000Z", "user": { "...": "User" } }
```

Hatalar: `400 VALIDATION_ERROR`, `409 EMAIL_TAKEN`

### `POST /api/auth/login` — herkes

İstek:

```json
{ "email": "ali.yilmaz@ogr.edu.tr", "password": "gizli1234" }
```

Yanıt `200`: `register` ile aynı (`token`, `expiresAt`, `user`).

Hatalar: `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS`, `403 ACCOUNT_DISABLED`

### `GET /api/auth/me` — giriş yapmış herkes

Yanıt `200`: `{ "user": User }`

Hatalar: `401 UNAUTHORIZED`

### `POST /api/auth/forgot-password` — herkes

Şifre sıfırlama bağlantısını e-postayla gönderir.

İstek: `{ "email": "ali.yilmaz@ogr.edu.tr" }`

Yanıt her zaman `200` ve aynıdır; hesap olup olmadığı bu uçla öğrenilemez:

```json
{ "message": "Bu e-posta adresiyle kayıtlı bir hesap varsa şifre sıfırlama bağlantısı gönderildi." }
```

- Hesap varsa ve aktifse `APP_URL/reset-password?token=...` bağlantısı gönderilir. Pasif hesaba gönderilmez.
- Token 32 rastgele bayttır (base64url). Veritabanında yalnızca SHA-256 özeti saklanır (`password_reset_tokens`).
- Bağlantı `RESET_TOKEN_TTL_MINUTES` (varsayılan 30) dakika geçerlidir. Yeni bağlantı istenince öncekiler geçersiz olur.
- Aynı hesaba `RESET_REQUEST_COOLDOWN_SECONDS` (varsayılan 60) saniye içinde ikinci e-posta gönderilmez.

Hatalar: `400 VALIDATION_ERROR`

### `POST /api/auth/reset-password` — herkes

İstek: `{ "token": "e-postadaki token", "password": "yeniSifre123" }` (`password` en az 8 karakter)

Yanıt `200`: `{ "message": "Şifreniz güncellendi. Yeni şifrenizle giriş yapabilirsiniz." }`. Oturum açılmaz; kullanıcı yeni şifreyle giriş yapar.

Token tek kullanımlıktır. Aynı token ile eşzamanlı iki istekten yalnızca biri başarılı olur. Başarılı sıfırlama kullanıcının bekleyen diğer bağlantılarını da kapatır.

Hatalar: `400 VALIDATION_ERROR`, `400 INVALID_RESET_TOKEN` (yanlış, kullanılmış, süresi dolmuş token ya da pasif hesap)

### E-posta gönderimi

Ortak modül `api/src/mail/mailer.js`. Taşıyıcı ortam değişkenlerine göre seçilir:

| Durum | Ne olur |
|---|---|
| `SMTP_HOST` tanımlı | Gerçek SMTP ile gönderilir (`SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`) |
| `SMTP_HOST` yok | Gönderilmez; alıcı, konu ve metin API loguna yazılır (geliştirmede sıfırlama bağlantısı buradan kopyalanır) |
| `NODE_ENV=test` | Bellek içi kutuya yazılır; testler `outbox` dizisine bakar |

`sendMail` hata fırlatmaz; e-posta gönderilemezse ana işlem etkilenmez, hata loglanır.

## Sunucu saati

### `GET /api/time` — giriş yapmış herkes

Geri sayım bu saate göre hizalanır: arayüz `now − istemci saati` farkını hesaplayıp sayacı bu farkla çalıştırır.

Yanıt `200`:

```json
{ "now": "2026-10-25T09:41:12.345Z" }
```

## Admin — kullanıcılar

Bu bölümdeki tüm uçlar yalnızca `admin` rolüne açıktır; diğer roller `403 FORBIDDEN` alır.

### `GET /api/admin/users`

Sorgu parametreleri (hepsi isteğe bağlı):

| Parametre | Değer |
|---|---|
| `role` | `admin`, `instructor`, `student` |
| `status` | `active`, `inactive` |
| `q` | Ad veya e-postada geçen metin (büyük/küçük harf duyarsız) |
| `page`, `pageSize` | Sayfalama |

Yanıt `200`: sayfalı `User` listesi, en yeni hesap önce.

Hatalar: `400 VALIDATION_ERROR`

### `PATCH /api/admin/users/:id/role`

İstek: `{ "role": "instructor" }`

Yanıt `200`: `{ "user": User }`

Hatalar: `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `409 CANNOT_MODIFY_SELF`, `409 CONFLICT` (dersi olan eğitmenin rolü değiştirilemez; önce dersler başka eğitmene geçmeli)

### `PATCH /api/admin/users/:id/status`

İstek: `{ "isActive": false }`

Pasifleştirilen kullanıcı giriş yapamaz ve elindeki token da hemen geçersiz sayılır. Hesap silinmez; verisi (teslimler, notlar) korunur.

Yanıt `200`: `{ "user": User }`

Hatalar: `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `409 CANNOT_MODIFY_SELF`

## Dersler

### `GET /api/courses` — giriş yapmış herkes

- Eğitmen: kendi verdiği dersler
- Öğrenci: kayıtlı olduğu dersler
- Admin: tüm dersler

Yanıt `200`: `{ "items": [Course] }`

### `POST /api/courses` — eğitmen

İstek:

```json
{ "code": "CEN317", "name": "Yazılım Mühendisliği", "term": "2026 Güz" }
```

Katılma kodu sunucuda üretilir (8 karakter, karışması kolay `0/O`, `1/I` harfleri olmadan).

Yanıt `201`: `{ "course": Course }`

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`

### `GET /api/courses/:id` — dersin eğitmeni, kayıtlı öğrenci, admin

Yanıt `200`: `{ "course": Course }`

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`

### `POST /api/courses/join` — öğrenci

İstek: `{ "joinCode": "K7M2QX9A" }` (büyük/küçük harf duyarsız)

Yanıt `201`: `{ "course": Course }`

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 INVALID_JOIN_CODE`, `409 ALREADY_ENROLLED`

### `GET /api/courses/catalog` — öğrenci

Ders kataloğu: sistemdeki tüm dersler. Katılma kodu dönmez; her derste öğrencinin kayıtlı olup olmadığı `enrolled` alanıyla gelir. Sıralama: dönem (yeniden eskiye), ders kodu.

Yanıt `200`: `{ "items": [ { "...": "Course", "enrolled": false } ] }`

Hatalar: `401 UNAUTHORIZED`, `403 FORBIDDEN` (öğrenci olmayan)

### `POST /api/courses/:id/enroll` — öğrenci

Katalogdan tek tıkla kayıt; katılma kodu gerekmez. Gövde boş.

Yanıt `201`: `{ "course": Course }`

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 ALREADY_ENROLLED`

### `GET /api/courses/:id/students` — dersin eğitmeni, admin

Yanıt `200`, ada göre sıralı:

```json
{
  "items": [
    { "id": 7, "fullName": "Ali Yılmaz", "email": "ali.yilmaz@ogr.edu.tr", "enrolledAt": "2026-10-21T12:00:00.000Z" }
  ]
}
```

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`

## Ödevler

### `GET /api/courses/:id/assignments` — dersin eğitmeni, kayıtlı öğrenci

- Eğitmen: taslaklar dahil tüm ödevler
- Öğrenci: yalnızca yayındaki ve kendisine atanmış ödevler (`assigneeIds`/`assignedTo` alanları öğrenciye dönmez). Her ödevde kendi durumu da gelir:

```json
{
  "items": [
    {
      "...": "Assignment",
      "effectiveDueAt": "2026-11-04T20:59:00.000Z",
      "myStatus": "submitted"
    }
  ]
}
```

- `effectiveDueAt`: öğrenciye ek süre tanınmışsa onun bitiş tarihi, yoksa `dueAt`
- `myStatus`: `submitted` (zamanında), `late` (geç teslim), `missing` (teslim yok)
- `excused`: eğitmen öğrenciyi bu ödevden muaf tuttuysa `true` (bkz. [Muaf tutma](#muaf-tutma)); öğrenci ödevi görmeye devam eder

Sıralama: `dueAt` artan.

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`

### `POST /api/courses/:id/assignments` — dersin eğitmeni

İstek: `Assignment` alanlarından `id`, `courseId`, `isPublished`, `publishedAt`, `createdAt`, `updatedAt` hariç hepsi. Ödev taslak olarak oluşur (`isPublished: false`); yönerge dosyası ayrıca `POST /api/assignments/:id/files` ile yüklenir. `scheduledPublishAt` verilirse ödev o zaman geldiğinde [zamanlanmış yayın işiyle](#zamanlanmış-yayın) kendiliğinden yayınlanır.

```json
{
  "title": "Ödev 1 — Gereksinim Analizi",
  "description": "SRS belgesini hazırlayın.",
  "dueAt": "2026-11-02T20:59:00.000Z",
  "weight": 20,
  "maxPoints": 100,
  "allowedExtensions": ["pdf", "docx"],
  "maxFileSizeBytes": 10485760,
  "latePolicy": "penalty",
  "lateWindowHours": 24,
  "latePenaltyPercent": 10,
  "missingCountsAsZero": true,
  "scheduledPublishAt": "2026-10-25T08:00:00.000Z"
}
```

Yanıt `201`: `{ "assignment": Assignment }`

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`

### `GET /api/assignments/:id` — dersin eğitmeni, kayıtlı öğrenci

Yanıt `200`: `{ "assignment": Assignment }`. Öğrenciye ayrıca `effectiveDueAt` ve `myStatus` (yukarıdaki gibi) ile yönerge dosyaları döner:

```json
{ "assignment": { "...": "Assignment", "effectiveDueAt": "...", "myStatus": "missing", "files": [{ "id": 4, "originalName": "yonerge.pdf", "sizeBytes": 120334 }] } }
```

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND` (öğrenci için taslak ya da kendisine atanmamış ödev de)

### `PATCH /api/assignments/:id` — dersin eğitmeni

İstek: `POST` ile aynı alanlar, hepsi isteğe bağlı; yalnızca gönderilenler değişir. Yayındaki ödevin teslim tarihi değiştirilebilir (arayüz onay ister); ağırlık değişirse ortalamalar kendiliğinden güncellenir. `dueAt` gönderilirse gelecekte olmalıdır. Geç teslim kuralları (`latePolicy`, `lateWindowHours`, `latePenaltyPercent`) mevcut ve gönderilen değerler **birleştirilerek** doğrulanır; örneğin `penalty` → `closed` için aynı istekte `lateWindowHours: 0` ve `latePenaltyPercent: 0` da gönderilmelidir. Ödevin rubriği varsa `maxPoints` ölçüt puanlarının toplamından farklı bir değere çekilemez (`400 VALIDATION_ERROR`, `details[].path = "maxPoints"`); önce rubrik güncellenmelidir. Gövde boşsa ödev değişmeden `200` ile döner.

`scheduledPublishAt` gönderilirse yeni (ya da aynı istekte gönderilen) `dueAt` ile birlikte denetlenir; `null` zamanlamayı kaldırır. Yalnızca `dueAt` değişiyorsa mevcut yayın zamanı yeni teslim tarihinden önce kalmalıdır (`400`, `path: "dueAt"`). Yayındaki ödeve yayın zamanı verilirse `409 ALREADY_PUBLISHED`.

`assigneeIds` gönderilirse atama listesi tamamen değişir (`null`/`[]`: tüm sınıf). Alanlar ve atama tek transaction'da yazılır; atama geçersizse hiçbir alan değişmez. Ödev yayındaysa yeni görebilir hale gelen öğrencilere `assignment_published` bildirimi gider.

Yanıt `200`: `{ "assignment": Assignment }`

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 ALREADY_PUBLISHED`

### `DELETE /api/assignments/:id` — dersin eğitmeni

Yanıt `204`

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`, `409 HAS_SUBMISSIONS`

### `POST /api/assignments/:id/publish` — dersin eğitmeni

Ödevi yayına alır ve ödevin atandığı öğrencilere (atama yoksa dersin tüm öğrencilerine) `notify()` ile bildirim gönderir. Teslim tarihi geçmişse yayınlanamaz. Zamanlanmış yayın varsa temizlenir (`scheduledPublishAt: null`).

Yanıt `200`: `{ "assignment": Assignment }`

Hatalar: `400 VALIDATION_ERROR` (teslim tarihi geçmiş), `403 FORBIDDEN`, `404 NOT_FOUND`, `409 ALREADY_PUBLISHED`

### Zamanlanmış yayın

API içindeki periyodik iş (`api/src/notifications/cron.js`, **her dakika**, `CRON_ENABLED=false` ile teslim hatırlatmasıyla birlikte kapanır) `scheduledPublishAt` zamanı gelmiş taslakları yayına alır: `isPublished: true`, `publishedAt` o an, `scheduledPublishAt: null`. Öğrencilere elle yayınla **aynı** `assignment_published` bildirimi gider (ortak kod: `api/src/services/publish.js`).

- Güncelleme `UPDATE ... WHERE is_published = FALSE ... RETURNING` ile yapılır: iş iki kez (ya da iki API kopyasında aynı anda) çalışsa, ya da aynı anda elle yayınlansa da ödev bir kez yayınlanır, bildirim bir kez gider. İş yayınladıktan sonra elle yayın `409 ALREADY_PUBLISHED` döner.
- İş gecikir ve teslim tarihi de geçmiş olursa ödev yayınlanmaz; zamanlaması temizlenir ve taslak kalır.
- Demo için beklemeden: `cd api && npm run cron:publish` (ya da `npm run cron:publish -- 2026-11-01T21:00:00Z`).

### `POST /api/assignments/:id/duplicate` — kaynak ödevin ve hedef dersin eğitmeni

Ödevi kopyalar: tüm ayarlar (`description`, `weight`, `maxPoints`, `allowedExtensions`, `maxFileSizeBytes`, geç teslim kuralları, `missingCountsAsZero`) , yönerge dosyaları (diskte ayrı birer kopya olarak) ve rubrik ölçütleri yeni bir **taslak** ödeve aktarılır. Aynı derse kopyalanırken atanan öğrenciler (`assigneeIds`) de aktarılır; başka derse kopyada kopya tüm sınıfa atanır. Teslimler, notlar, ek süreler ve `scheduledPublishAt` kopyalanmaz. Kaynak yayında olsa da kopya taslaktır.

İstek (tüm alanlar isteğe bağlı; gönderilmeyen alan kaynaktan alınır):

```json
{ "courseId": 4, "dueAt": "2027-03-10T20:59:00.000Z", "title": "Ödev 1 — Gereksinim Analizi" }
```

- `courseId`: hedef ders; eğitmen bu dersin de eğitmeni olmalı (`403`), ders yoksa `404`
- `dueAt`: gelecekte olmalı. Gönderilmezse kaynağın teslim tarihi kullanılır; o tarih geçmişse `400` (`path: "dueAt"`)

Yanıt `201`:

```json
{ "assignment": Assignment, "files": [{ "id": 9, "originalName": "yonerge.pdf", "sizeBytes": 120334 }] }
```

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 FILE_MISSING` (kaynağın yönerge dosyası depoda yok; hiçbir şey oluşturulmaz)

## Ek süre

### `POST /api/assignments/:id/extensions` — dersin eğitmeni

Tek bir öğrenciye yeni bitiş tarihi tanır. Aynı öğrenciye tekrar gönderilirse önceki ek sürenin yerine geçer.

İstek:

```json
{ "studentId": 7, "newDueAt": "2026-11-04T20:59:00.000Z" }
```

- `newDueAt`: ödevin `dueAt` değerinden sonra ve gelecekte olmalı
- `studentId`: derse kayıtlı bir öğrenci olmalı

Yanıt `201` (yeni) veya `200` (güncellendi):

```json
{ "extension": { "id": 9, "assignmentId": 12, "studentId": 7, "newDueAt": "2026-11-04T20:59:00.000Z", "createdAt": "..." } }
```

Hatalar: `400 VALIDATION_ERROR` (öğrenci derse kayıtlı değil dahil), `403 FORBIDDEN`, `404 NOT_FOUND`

## Muaf tutma

Eğitmen bir öğrenciyi bir ödevden muaf tutabilir (Canvas "Excused"; veritabanında `assignment_excusals`, SQL'de `is_excused(ödev, öğrenci)`). Muaf ödev öğrencinin ortalamasına **hiç girmez** (eksik ya da 0 sayılmaz; teslim edilip notlanmış olsa bile). Ders istatistiklerinde (`assignedCount`, `missingCount`), eksik teslim listesinde, ödev not istatistiklerinde ve teslim hatırlatmalarında öğrenci atlanır; not çizelgesi CSV'sinde hücreye `Muaf` yazılır; takvimde durum `excused` olur. Öğrenci ödevi görmeye ve isterse teslim etmeye devam eder; arayüz "Bu ödevden muaf tutuldunuz" gösterir. Grup ödevinde muafiyet öğrenci başınadır (grubun notu diğer üyeler için sayılmaya devam eder).

### `PUT /api/assignments/:id/excusals/:studentId` — dersin eğitmeni

İstek (gövde isteğe bağlı): `{ "reason": "Sağlık raporu" }` — `reason` en fazla 500 karakter, varsayılan `""` (yalnızca eğitmene gösterilir).

Yanıt `201` (yeni) veya `200` (açıklama güncellendi):

```json
{ "excusal": { "assignmentId": 12, "studentId": 7, "reason": "Sağlık raporu", "excusedBy": 2, "createdAt": "..." } }
```

Hatalar: `400 VALIDATION_ERROR` (öğrenci derse kayıtlı değil ya da ödev ona atanmamış), `403 FORBIDDEN`, `404 NOT_FOUND`

### `DELETE /api/assignments/:id/excusals/:studentId` — dersin eğitmeni

Muafiyeti kaldırır → `204`. Öğrenci muaf değilse `404 NOT_FOUND`.

## Özel yorumlar

Google Classroom'daki "Özel yorumlar" gibi: bir öğrenci ile dersin eğitmeni arasında ödev hakkında özel yazışma (veritabanında `assignment_private_comments`). Not geri bildiriminden farkı, teslim ya da not olmadan da kullanılabilmesidir. Konuşma **öğrenci başınadır**; grup ödevinde de her üyenin eğitmenle kendi konuşması vardır. Yalnızca o öğrenci ve dersin eğitmeni görür.

Yeni mesajda karşı tarafa `private_comment` bildirimi gider (`relatedId`: ödev id'si). Öğrenci yazınca eğitmene `"<Ad Soyad> özel yorum yazdı: <ödev>"`, eğitmen yazınca öğrenciye `"Eğitmeninizden özel yorum: <ödev>"`.

**PrivateComment**

```json
{
  "id": 5,
  "assignmentId": 12,
  "studentId": 7,
  "author": { "id": 7, "fullName": "Ali Yılmaz", "role": "student" },
  "body": "Raporda kaynakça zorunlu mu?",
  "createdAt": "2026-11-01T10:00:00.000Z"
}
```

### `GET /api/assignments/:id/private-comments` — kayıtlı öğrenci, dersin eğitmeni

Öğrenci kendi konuşmasını alır; eğitmen `?studentId=` vermelidir. Yanıt: `{ "items": [PrivateComment] }` (eskiden yeniye).

- Öğrenci: taslak ya da kendisine atanmamış ödev `404`, derse kayıtlı değilse `403`
- Eğitmen: `studentId` yoksa, öğrenci derse kayıtlı değilse ya da ödev ona atanmamışsa `400 VALIDATION_ERROR`

### `POST /api/assignments/:id/private-comments` — kayıtlı öğrenci, dersin eğitmeni

İstek: `{ "body": "..." }` (1–2000 karakter, kırpılır). Eğitmen `?studentId=` ile yazar. Yanıt `201 { "comment": PrivateComment }`.

Hatalar: yukarıdakiler ve eğitmen taslak ödeve yazarsa `409 NOT_PUBLISHED`.

### `GET /api/assignments/:id/private-comments/summary` — dersin eğitmeni

Konuşması olan öğrenciler (ada göre):

```json
{
  "items": [
    {
      "student": { "id": 7, "fullName": "Ali Yılmaz", "email": "ali.yilmaz@ogr.edu.tr" },
      "count": 3,
      "lastMessageAt": "2026-11-01T10:00:00.000Z",
      "awaitingReply": true
    }
  ]
}
```

- `awaitingReply`: son mesaj öğrenciden (eğitmen henüz cevap vermemiş)

## Akran değerlendirmesi

Canvas "Peer reviews" / Moodle "Workshop" gibi: öğrenciler birbirlerinin teslimlerini değerlendirir (veritabanında `peer_review_settings`, `peer_review_assignments`). **Biçimlendiricidir:** akran puanları nota, ortalamaya ve istatistiklere girmez.

- Yalnızca **bireysel dosya ödevinde** açılabilir (grup ödevi ve quiz `409 NOT_ELIGIBLE`). Akran değerlendirmesi açıkken ödev grup ödevine ya da quize çevrilemez (`PATCH /api/assignments/:id` → `409 PEER_REVIEW_ENABLED`).
- **Dağıtım:** teslim yapan (derse kayıtlı, ödev atanmış, dosyalı teslimi olan) her öğrenciye `reviewsPerStudent` kadar **başka** öğrencinin **son** teslimi atanır; teslim edenlerin sayısı azsa `teslim eden − 1` ile sınırlanır. Dengelidir: ilk dağıtımda herkes N teslim değerlendirir ve N değerlendirme alır. Sıra (ödev, öğrenci) özetiyle belirlenen sabit bir karışımdır. Teslim tarihi geçtikten sonra ilk erişimde (öğrenci görevleri / alınanlar ya da eğitmen özeti) **otomatik** dağıtılır; eğitmen istediği an `POST .../distribute` ("Dağıt") ile elle de dağıtabilir. Dağıtım artımlıdır: var olan görevler korunur, sonradan teslim edenler yeniden "Dağıt" ile eklenir.
- Yeni görev alan öğrencilere mevcut `assignment_published` türüyle `"Akran değerlendirmesi: <ödev>"` bildirimi gider (`relatedId`: ödev id'si).
- **Değerlendirme biçimi:** `useRubric: true` ve ödevin rubriği varsa değerlendirici her ölçüte puan verir (`mode: "rubric"`, `score` ölçüt puanlarının toplamıdır); aksi halde 1–5 tam puan + yorum (`mode: "score"`).
- **Anonimlik:** `anonymous: true` ise öğrenci ne değerlendirdiği teslimin yazarını ne de kendisini değerlendireni görür (`author`/`reviewer` `null`, yerine `label`: "Teslim 1", "Değerlendirici 1"). Eğitmen adları her zaman görür.
- **Dosya erişimi:** değerlendiriciye atanan teslim sürümünün dosyası `GET /api/files/submissions/:fileId` ile indirilebilir (derse kayıtlı, ödev yayında ve kendisine atanmış olmalı). Başka teslimler `403`.

**PeerReviewSettings**

```json
{
  "assignmentId": 12,
  "reviewsPerStudent": 2,
  "anonymous": true,
  "reviewDueAt": "2026-11-20T20:59:00.000Z",
  "useRubric": false,
  "distributedAt": null
}
```

### `GET /api/assignments/:id/peer-review/settings` — dersin eğitmeni

Yanıt: `{ "eligible": true, "hasRubric": false, "settings": PeerReviewSettings | null }`

### `PUT /api/assignments/:id/peer-review/settings` — dersin eğitmeni

İstek: `{ "reviewsPerStudent": 1–5, "anonymous": true, "reviewDueAt": "ISO 8601", "useRubric": false }`. Yanıt `201` (açıldı) ya da `200` (güncellendi) `{ "settings": PeerReviewSettings }`.

Hatalar: `400` (`reviewDueAt` teslim tarihinden sonra değil; rubrik yokken `useRubric: true`), `409 NOT_ELIGIBLE`, gönderilmiş değerlendirme varken `useRubric` değişirse `409 REVIEWS_STARTED`.

### `DELETE /api/assignments/:id/peer-review/settings` — dersin eğitmeni

Akran değerlendirmesini kapatır; tüm görevler ve değerlendirmeler silinir. `204`; açık değilse `404`.

### `POST /api/assignments/:id/peer-review/distribute` — dersin eğitmeni

Elle dağıtım. Yanıt: `{ "created": 8, "settings": PeerReviewSettings }` (`created`: eklenen görev sayısı). Hatalar: açık değilse `404`, taslak ödev `409 NOT_PUBLISHED`, `409 NOT_ELIGIBLE`.

### `GET /api/assignments/:id/peer-review/my-tasks` — kayıtlı öğrenci

Kapalıysa `{ "enabled": false, "settings": null, "items": [] }`. Açıksa:

```json
{
  "enabled": true,
  "settings": { "...": "PeerReviewSettings" },
  "mode": "score",
  "criteria": [],
  "canReview": true,
  "items": [
    {
      "id": 31,
      "submittedAt": null,
      "score": null,
      "comment": "",
      "rubricScores": null,
      "author": null,
      "label": "Teslim 1",
      "submission": {
        "id": 88, "version": 2, "submittedAt": "2026-11-12T09:00:00.000Z",
        "file": { "id": 54, "originalName": "rapor.pdf", "sizeBytes": 183245 }
      }
    }
  ]
}
```

- `criteria` (rubrik modunda): `[{ "id", "title", "description", "maxPoints" }]`
- `canReview`: değerlendirme son tarihi geçmediyse `true`
- Taslak / atanmamış ödev `404`, kayıtsız öğrenci `403`

### `GET /api/assignments/:id/peer-review/received` — kayıtlı öğrenci

Öğrencinin kendi teslimlerine gelen **gönderilmiş** değerlendirmeler: `{ "enabled", "settings", "mode", "criteria", "pending": 1, "items": [{ "id", "submittedAt", "score", "comment", "rubricScores", "reviewer": null | { "id", "fullName" }, "label": "Değerlendirici 1", "submissionVersion": 2 }] }`. `pending`: henüz gönderilmemiş değerlendirme sayısı.

### `GET /api/assignments/:id/peer-review/overview` — dersin eğitmeni

```json
{
  "settings": { "...": "PeerReviewSettings" },
  "mode": "score",
  "criteria": [],
  "stats": { "totalTasks": 8, "completedTasks": 5, "completionRate": 63 },
  "students": [
    { "student": { "id": 7, "fullName": "Ali Yılmaz" }, "assigned": 2, "completed": 1, "received": 2, "averageReceived": 4.5 }
  ],
  "items": [
    {
      "id": 31, "submittedAt": "...", "score": 4, "comment": "...", "rubricScores": null,
      "reviewer": { "id": 7, "fullName": "Ali Yılmaz" },
      "author": { "id": 9, "fullName": "Ayşe Demir" },
      "submission": { "id": 88, "version": 2, "submittedAt": "...", "file": { "id": 54, "originalName": "rapor.pdf", "sizeBytes": 183245 } }
    }
  ]
}
```

Açık değilse `404`.

### `PUT /api/peer-reviews/:id` — görevin değerlendiricisi (öğrenci)

Değerlendirmeyi gönderir ya da günceller (son tarihe kadar). İstek:

- Basit mod: `{ "score": 1–5, "comment": "..." }` (yorum en fazla 2000 karakter, kırpılır)
- Rubrik modu: `{ "rubricScores": [{ "criterionId": 3, "points": 8, "comment": "" }], "comment": "..." }` — her ölçüt bir kez puanlanmalı, puan ölçütün azami puanını aşamaz

Yanıt `200 { "review": { "id", "submittedAt", "score", "comment", "rubricScores", "author", "submission" } }`.

Hatalar: `400 VALIDATION_ERROR`, başkasının görevi / eğitmen / atanmamış ödev `404`, kayıtsız öğrenci `403`, son tarih geçtiyse `409 REVIEW_CLOSED`.

## Grup ödevleri

`isGroup: true` olan ödevde eğitmen öğrencileri adlandırılmış gruplara ayırır (veritabanında `assignment_groups`, `assignment_group_members`). Bir öğrenci bir ödevde en fazla bir gruptadır; üyeler derse kayıtlı ve ödevin atandığı öğrenciler olmalıdır.

- **Teslim:** grubun herhangi bir üyesi grup adına yükler (`submissions.group_id`, yükleyen `student_id`'de). Sürümler grup başına numaralanır. Grubu olmayan öğrenci yükleyemez (`409 NO_GROUP`, dosya okunmadan). Üyelerin hepsi grubun tüm sürümlerini `my-submissions`'ta görür ve dosyalarını indirebilir; her sürümde `submittedBy: { id, fullName }` döner.
- **Süre ve ek süre:** grubun bitiş tarihi ortaktır: ödevin `dueAt`'i ya da üyelere verilmiş ek sürelerin **en geç** olanı (SQL: `extension_due_at(assignment_id, student_id)`). Bir üyeye ek süre vermek tüm grubu kapsar; üye gruptan çıkarılırsa ek süresi gruptan da çıkar.
- **Not:** eğitmen grubun son sürümüne bir kez not girer; not grubun **her üyesi** için geçerlidir (ortalama görünümü, `my-average`, ders istatistikleri, not istatistikleri, not çizelgesi CSV'si). Not geri verildiğinde (`returnNow`, `POST /api/submissions/:id/return`, `return-grades`) tüm üyelere `grade_posted` bildirimi gider; geri bildirime her üye erişir.
- **Sahiplik:** teslim, grubun **şimdiki** üyelerine aittir (SQL: `is_submission_of(submission.student_id, submission.group_id, student_id)`). Gruptan çıkarılan öğrenci grubun teslimini ve notunu artık görmez; başka gruba taşınırsa yeni grubunun teslimi onundur.
- **Raporlar / hatırlatma:** teslim eden grubun üyeleri teslim etmiş sayılır (eksik teslim listesi, hatırlatmalar, takvimdeki `submittedCount`).
- **Benzerlik:** grupların son teslimleri birbiriyle karşılaştırılır; her kayıtta `student` yükleyen üye, `group: { id, name, memberNames }` grubun bilgisidir.

### `GET /api/assignments/:id/groups` — dersin eğitmeni

```json
{
  "isGroup": true,
  "groups": [
    { "id": 3, "name": "Grup 1", "members": [{ "id": 7, "fullName": "Ali Yılmaz", "email": "ali@ornek.edu.tr" }], "submissionCount": 2 }
  ],
  "ungroupedStudents": [{ "id": 9, "fullName": "Can Demir", "email": "can@ornek.edu.tr" }]
}
```

`ungroupedStudents`: ödevin atandığı ama hiçbir grupta olmayan öğrenciler.

### `POST /api/assignments/:id/groups` — dersin eğitmeni

İstek: `{ "name": "Kırmızı", "memberIds": [7, 8] }` (`name` 1–100 karakter, ödevde tekil; `memberIds` isteğe bağlı). Yanıt `201`: `{ "group": Group }`.

Hatalar: `400 VALIDATION_ERROR` (kayıtsız/atanmamış öğrenci), `403 FORBIDDEN`, `404 NOT_FOUND`, `409 NOT_GROUP_ASSIGNMENT`, `409 ALREADY_IN_GROUP`, `409 GROUP_NAME_TAKEN`

### `PATCH /api/assignments/:id/groups/:groupId` — dersin eğitmeni

İstek: `{ "name"?: "Mavi", "memberIds"?: [7, 9] }`. `memberIds` gönderilirse üye listesi tamamen değişir. Yanıt `200`: `{ "group": Group }`. Hatalar POST ile aynı.

### `DELETE /api/assignments/:id/groups/:groupId` — dersin eğitmeni

Yanıt `204`. Teslim yapmış grup silinemez: `409 GROUP_HAS_SUBMISSIONS`.

### `POST /api/assignments/:id/groups/random` — dersin eğitmeni

"Rastgele N kişilik gruplar oluştur". İstek: `{ "size": 3, "replace": false }` (`size` 2–50). Grupsuz öğrenciler karıştırılıp `⌈n/size⌉` gruba dağıtılır; boyutlar en fazla 1 farklıdır (7 öğrenci, 3 kişilik → 3, 2, 2). Adlar `Grup 1`, `Grup 2`… (mevcut adlarla çakışmayan ilk numaralar). `replace: true` mevcut tüm grupları silip herkesi yeniden dağıtır (teslim yapmış grup varsa `409 GROUP_HAS_SUBMISSIONS`).

Yanıt `201`: `{ "createdCount": 2, "isGroup": true, "groups": [...], "ungroupedStudents": [] }`. Grupsuz öğrenci yoksa `409 NO_UNGROUPED_STUDENTS`.

### `GET /api/assignments/:id/my-group` — derse kayıtlı öğrenci

```json
{ "isGroup": true, "group": { "id": 3, "name": "Grup 1", "members": [{ "id": 7, "fullName": "Ali Yılmaz" }] } }
```

Grup ödevi değilse ya da öğrenci grupta değilse `group: null`.

## Teslimler

### `POST /api/assignments/:id/submissions` — derse kayıtlı öğrenci (Üye 3)

Dosya yükleme hattı Üye 3'ündür; adımlar `docs/is-bolumu.pdf` §3.1'de. `multipart/form-data`, dosya `file` alanında. Her yükleme yeni bir sürüm oluşturur; eski sürümler silinmez ama ortalamaya yalnızca son sürüm girer.

Yanıt `201`:

```json
{
  "submission": {
    "id": 88,
    "assignmentId": 12,
    "version": 2,
    "isLate": false,
    "submittedAt": "2026-11-01T18:22:05.000Z",
    "file": { "id": 55, "originalName": "odev1.pdf", "sizeBytes": 482113 }
  }
}
```

Grup ödevinde yanıtta ayrıca `groupId` döner ve sürüm grup başına numaralanır.

Hatalar: `403 FORBIDDEN`, `403 DEADLINE_PASSED`, `404 NOT_FOUND`, `409 NO_GROUP` (grup ödevinde öğrenci grupta değil), ayrıca [dosya yükleme hata kodları](#dosya-yükleme-hata-kodları-13)

### `GET /api/assignments/:id/submissions` — dersin eğitmeni

Dersteki **her öğrenci** için bir satır döner (teslim etmeyenler dahil); notlandırma ekranının sol listesi budur.

```json
{
  "items": [
    {
      "student": { "id": 7, "fullName": "Ali Yılmaz", "email": "ali.yilmaz@ogr.edu.tr" },
      "status": "late",
      "extension": { "newDueAt": "2026-11-04T20:59:00.000Z" },
      "latestSubmission": {
        "id": 88,
        "version": 2,
        "isLate": true,
        "submittedAt": "2026-11-03T08:10:00.000Z",
        "file": { "id": 55, "originalName": "odev1.pdf", "sizeBytes": 482113 }
      },
      "grade": { "...": "Grade" }
    }
  ]
}
```

- `status`: `submitted`, `late`, `missing`
- `extension`, `latestSubmission`, `grade`: yoksa `null`
- `excused`: öğrenci ödevden muaf tutulduysa `true`; `excusal`: `{ reason, createdAt }` ya da `null`

Sorgu parametresi `?filter=ungraded|draft|late|all` (varsayılan `all`). `draft`: notlanmış ama henüz geri verilmemiş (`grade.returnedAt = null`) öğrenciler. Bu liste eğitmen içindir; taslak notlar da döner.

**Grup ödevinde** satırlar grup başınadır: `student: null`, `group: { id, name, members: [{ id, fullName, email, excused }] }`, `latestSubmission.submittedBy: { id, fullName }`, `extension` grubun ortak ek süresidir. Yanıtta ayrıca `ungroupedStudents` (grupsuz, teslim yapamayan öğrenciler; `excused` bayrağıyla) döner.

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`

### `GET /api/assignments/:id/my-submissions` — derse kayıtlı öğrenci

Öğrencinin bu ödevdeki tüm sürümleri, en yeni önce (grup ödevinde grubun tüm sürümleri; her sürümde `submittedBy: { id, fullName }`). Not yalnızca notu **geri verilmiş** sürümde dolu gelir; taslak not `null` döner (taslağın varlığı da belli edilmez). Arayüz son sürümde "Not henüz geri verilmedi" gösterir.

```json
{
  "items": [
    {
      "id": 88,
      "version": 2,
      "isLate": false,
      "submittedAt": "2026-11-01T18:22:05.000Z",
      "file": { "id": 55, "originalName": "odev1.pdf", "sizeBytes": 482113 },
      "grade": null
    }
  ]
}
```

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`

## Rubrik (dereceli puanlama anahtarı)

Eğitmen bir ödeve ölçütlerden oluşan bir rubrik ekleyebilir. Her ölçütün başlığı, isteğe bağlı açıklaması, azami puanı ve isteğe bağlı sıralı performans düzeyleri (ör. "Mükemmel: 60", "Yeterli: 40") vardır. Rubrik varsa not ölçüt bazında girilebilir; not, ölçüt puanlarının toplamıdır. Rubriği olmayan ödevlerde davranış değişmez.

**Kural:** ölçütlerin `maxPoints` toplamı ödevin `maxPoints` değerine **eşit** olmalıdır (kuruş hassasiyetinde karşılaştırılır; `33.33 + 33.33 + 33.34 = 100` geçerlidir).

**Rubric**

```json
{
  "assignmentId": 12,
  "totalPoints": 100,
  "inUse": false,
  "criteria": [
    {
      "id": 5,
      "position": 0,
      "title": "İçerik",
      "description": "Gereksinimler eksiksiz mi?",
      "maxPoints": 60,
      "levels": [{ "label": "Mükemmel", "points": 60 }, { "label": "Yeterli", "points": 40 }]
    },
    { "id": 6, "position": 1, "title": "Biçim", "description": "", "maxPoints": 40, "levels": [] }
  ]
}
```

- Rubrik yoksa `criteria: []`, `totalPoints: 0`.
- `inUse`: bu rubrikle en az bir not girildiyse `true`; o andan sonra rubrik değiştirilemez.
- `levels` yalnızca yol göstericidir; eğitmen ölçüte `0 ≤ puan ≤ maxPoints` aralığında herhangi bir puan verebilir.

### `GET /api/assignments/:id/rubric` — dersin eğitmeni, kayıtlı öğrenci

Yanıt `200`: `{ "rubric": Rubric }`. Öğrenci yalnızca yayındaki ödevin rubriğini görür.

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND` (öğrenci için taslak ödev de)

### `PUT /api/assignments/:id/rubric` — dersin eğitmeni

Rubriğin **tamamını** değiştirir (ölçütler yeniden oluşturulur, `id`'leri değişir). Boş dizi rubriği kaldırır.

İstek:

```json
{
  "criteria": [
    { "title": "İçerik", "description": "Gereksinimler eksiksiz mi?", "maxPoints": 60,
      "levels": [{ "label": "Mükemmel", "points": 60 }, { "label": "Yeterli", "points": 40 }] },
    { "title": "Biçim", "maxPoints": 40 }
  ]
}
```

| Alan | Kural |
|---|---|
| `criteria` | En fazla 50 ölçüt; sıra dizideki sıradır |
| `title` | Boş olamaz, en fazla 200 karakter |
| `description` | İsteğe bağlı, en fazla 1000 karakter |
| `maxPoints` | `> 0`, en fazla 2 ondalık; toplamları ödevin `maxPoints` değerine eşit olmalı (`details[].path = "criteria"`) |
| `levels` | İsteğe bağlı, en fazla 10 düzey; `label` boş olamaz (≤ 100 karakter), `0 ≤ points ≤ ölçüt maxPoints` |

Yanıt `200`: `{ "rubric": Rubric }`

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 RUBRIC_IN_USE` (rubrikle not girilmiş)

Veritabanı: `rubric_criteria` (ödev silinince silinir) ve `grade_rubric_scores` (not ya da ölçüt silinince silinir) tabloları, migration `1797700000000_rubrics.sql`.

## Quiz (test)

Teams Forms testleri, Moodle ve Canvas quizleri benzeri. Quiz, `kind: "quiz"` olan bir **ödevdir**: yayın, zamanlanmış yayın, teslim tarihi, geç teslim kuralı, ağırlık, atanan öğrenciler, ek süre ve takvim dosya ödevleriyle aynı çalışır. Öğrenci bir denemeyi gönderdiğinde normal bir teslim (yeni sürüm, dosyasız: `file: null`) açılır ve objektif sorular otomatik puanlanarak bu teslime not yazılır; teslim listeleri, `filter=draft`, geri verme uçları, ortalama ve raporlar değişmeden çalışır. Ortalamaya (dosya ödevlerinde olduğu gibi) **son** deneme girer.

- Dosya teslimi (`POST /api/assignments/:id/submissions`) quizde `409 QUIZ_ASSIGNMENT` döner; quiz uçları dosya ödevinde `409 NOT_A_QUIZ` döner. Yönerge dosyası (`POST /api/assignments/:id/files`) quize de eklenebilir.
- **Yayın kuralı:** quizde en az bir soru olmalı ve soru puanlarının toplamı ödevin `maxPoints` değerine eşit olmalı; değilse `POST /api/assignments/:id/publish` → `400 VALIDATION_ERROR` (`details[].path = "quiz"`). Zamanlanmış yayın hazır olmayan quizi yayınlamaz; quiz düzeltilince (teslim tarihinden önce) bir sonraki çalıştırmada yayınlanır. Yayındaki quizde `maxPoints` ve soru toplamı uyumlu kalmalıdır (`PATCH` → `400`, `path: "maxPoints"`).
- `kind` yalnızca taslak ve teslimsiz ödevde değişir (`409 ALREADY_PUBLISHED` / `409 HAS_SUBMISSIONS`). Ödev kopyalanınca sorular ve ayarlar da kopyalanır (denemeler kopyalanmaz).

**Soru türleri** (`type`) ve `correct` biçimi:

| `type` | `options` | `correct` | Öğrenci cevabı | Puanlama |
|---|---|---|---|---|
| `single` | 2–10 metin | seçenek sırası (`0`'dan) | sıra (`1`) | eşitse tam puan |
| `multiple` | 2–10 metin | sıra dizisi (`[0, 2]`) | sıra dizisi | küme tam eşleşirse tam puan (kısmi puan yok) |
| `true_false` | `[]` | `true` / `false` | `true` / `false` | eşitse tam puan |
| `short_text` | `[]` | örnek cevap metni ya da `null` | metin (≤ 5000) | eğitmen elle puanlar |

**Ayarlar** (`settings`): `timeLimitMinutes` (1–600 ya da `null` = sınırsız), `maxAttempts` (1–10, varsayılan 1), `shuffleQuestions` (soru sırası her denemede karıştırılır), `showCorrectAnswers` (not geri verilince doğru cevaplar gösterilsin; varsayılan `true`), `autoReturn` ("otomatik geri ver"; varsayılan `true`).

**Not akışı (#84 geri verme kuralları):** gönderimde not `points = otomatik puan` ile yazılır; geç teslimse ceza dosya ödevindeki gibi hesaplanır. Quizde açık uçlu soru yoksa ve `autoReturn` açıksa not hemen geri verilir (`grade_posted` bildirimi gider); aksi halde **taslaktır** ve eğitmen açık uçlu cevapları puanlayıp geri verir (`manual-points` ile `returnNow`, ya da mevcut `POST /api/submissions/:id/return` / `return-grades`). Öğrenci, notu geri verilmeden ne puanı ne de `correct` alanlarını görür; `showCorrectAnswers: false` ise geri verildikten sonra da görmez.

**Süre (sunucuda):** deneme başlarken `expiresAt = min(başlangıç + timeLimitMinutes, ödevin kapanışı)` yazılır; kapanış öğrencinin (ek süreli) teslim tarihi, geç teslim penceresi varsa onun sonudur. `expiresAt` + 30 sn paydan sonra kayıt `409 ATTEMPT_EXPIRED` döner; gönderme isteği gövdedeki cevapları yok sayar ve **kayıtlı** cevaplarla `expiresAt` zamanında teslim eder. Gönderilmeden süresi dolan denemeler, öğrenci ya da eğitmen quiz uçlarını açtığında aynı şekilde kendiliğinden gönderilir.

### `GET /api/assignments/:id/quiz` — dersin eğitmeni, kayıtlı öğrenci

Eğitmene düzenleyici görünümü döner:

```json
{
  "quiz": {
    "assignmentId": 12,
    "settings": { "timeLimitMinutes": 20, "maxAttempts": 1, "shuffleQuestions": false, "showCorrectAnswers": true, "autoReturn": true },
    "questions": [
      { "id": 31, "position": 1, "type": "single", "prompt": "2 + 2 = ?", "options": ["3", "4"], "correct": 1, "points": 40 }
    ],
    "totalPoints": 40,
    "maxPoints": 100,
    "attemptCount": 0,
    "locked": false
  }
}
```

`locked: true`: en az bir deneme başladı, sorular artık değiştirilemez (ayarlar değişebilir).

Öğrenciye (yayındaki ve kendisine atanmış quiz) yalnızca özet döner; sorular deneme başlatılınca gelir:

```json
{ "quiz": { "assignmentId": 12, "settings": { "timeLimitMinutes": 20, "maxAttempts": 1, "showCorrectAnswers": true }, "questionCount": 3, "totalPoints": 100, "attemptsUsed": 0, "openAttemptId": null } }
```

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`, `409 NOT_A_QUIZ`

### `PUT /api/assignments/:id/quiz` — dersin eğitmeni

İstek: `{ "settings"?: {...}, "questions"?: [{ "type", "prompt", "options", "correct", "points" }] }`. `settings` kısmidir (gönderilmeyen ayar korunur). `questions` gönderilirse tüm soru listesi bu sırayla yeniden yazılır (en fazla 100; puan > 0, en fazla 2 ondalık). Hatalı soru `details[].path` ile işaretlenir: `questions.0.correct`, `questions.1.options`.

Yanıt `200`: `{ "quiz": ... }` (GET ile aynı)

Hatalar: `400 VALIDATION_ERROR` (yayındaki quizde toplam ≠ `maxPoints` için `path: "questions"`), `403`, `404`, `409 NOT_A_QUIZ`, `409 QUIZ_IN_USE` (deneme başladıktan sonra soru değişikliği)

### `POST /api/assignments/:id/quiz/attempts` — derse kayıtlı öğrenci

Deneme başlatır (`201`); açık deneme varsa onu döner (`200`, sayfa yenilemede kaldığı yerden devam). Yanıtta sorular gösterim sırasıyla ve **`correct` olmadan** gelir:

```json
{
  "attempt": {
    "id": 77, "attemptNo": 1, "status": "in_progress",
    "startedAt": "2026-12-22T10:00:00.000Z", "expiresAt": "2026-12-22T10:20:00.000Z",
    "answers": {},
    "questions": [{ "id": 31, "position": 1, "type": "single", "prompt": "2 + 2 = ?", "options": ["3", "4"], "points": 40 }]
  }
}
```

Hatalar: `403 DEADLINE_PASSED`, `404 NOT_FOUND` (taslak / atanmamış), `409 MAX_ATTEMPTS`, `409 NOT_A_QUIZ`, `409 QUIZ_EMPTY`

### `PUT /api/assignments/:id/quiz/attempts/:attemptId` — denemenin sahibi öğrenci

Otomatik kayıt. İstek: `{ "answers": { "31": 1, "32": [0, 2], "33": true, "34": "metin" } }` — mevcut cevaplarla birleştirilir; `null` cevabı temizler. Biçimi soruya uymayan cevap ya da quizde olmayan soru `400` (`path: "answers.<soruId>"`).

Yanıt `200`: `{ "attempt": { "id": 77, "answers": {...}, "savedAt": "..." } }`

Hatalar: `400`, `404` (başkasının denemesi), `409 ATTEMPT_SUBMITTED`, `409 ATTEMPT_EXPIRED`

### `POST /api/assignments/:id/quiz/attempts/:attemptId/submit` — denemenin sahibi öğrenci

İstek (isteğe bağlı): `{ "answers": {...} }` — son cevaplar kaydedilip gönderilir. Teslim tarihi ve geç teslim kuralı dosya ödevindeki gibi uygulanır (`isLate`).

Yanıt `201`:

```json
{
  "attempt": { "id": 77, "attemptNo": 1, "status": "submitted", "submittedAt": "..." },
  "submission": { "id": 501, "assignmentId": 12, "version": 1, "isLate": false, "submittedAt": "..." },
  "gradeReturned": true
}
```

Hatalar: `400`, `403 DEADLINE_PASSED`, `404`, `409 ATTEMPT_SUBMITTED`

### `GET /api/assignments/:id/quiz/my-attempts` — derse kayıtlı öğrenci

Öğrencinin denemeleri (yeniden eskiye). `status` ∈ `in_progress`, `submitted`, `expired` (ödev kapanmışken süresi dolan, teslim edilemeyen deneme). `grade` ve `results` yalnızca not geri verildiyse dolu, aksi halde `null`; `results[].correct` yalnızca `showCorrectAnswers` açıksa bulunur.

```json
{
  "items": [{
    "id": 77, "attemptNo": 1, "status": "submitted", "startedAt": "...", "expiresAt": "...", "submittedAt": "...",
    "submissionId": 501, "isLate": false,
    "grade": { "...": "Grade" },
    "results": [{ "id": 31, "position": 1, "type": "single", "prompt": "...", "options": ["3", "4"], "points": 40,
                  "correct": 1, "answer": 1, "awardedPoints": 40, "needsManual": false }]
  }]
}
```

### `GET /api/assignments/:id/quiz/attempts` — dersin eğitmeni

Tüm denemeler (öğrenci adı, deneme no sırasıyla). Her öğe: yukarıdaki alanlar + `student`, `isLatest` (deneme öğrencinin son teslimi mi; not yalnızca son teslimde değişir), `autoPoints`, `manualPoints` (elle verilen puanların toplamı), `needsReview` (puanlanmamış açık uçlu soru var), `grade` (taslak dahil) ve doğru cevaplı `results`. Açık uçlu sorularda puan verilmediyse `awardedPoints: null`.

### `PUT /api/assignments/:id/quiz/attempts/:attemptId/manual-points` — dersin eğitmeni

İstek: `{ "scores": [{ "questionId": 34, "points": 30 }], "returnNow": false }`. Yalnızca `short_text` sorular puanlanır; puan `0 ≤ puan ≤ soru puanı` (`points: null` puanı kaldırır). Not yeniden hesaplanır: `otomatik puan + elle verilen puanlar`, geç cezası yeniden uygulanır. Taslak not taslak kalır; `returnNow: true` aynı adımda geri verir ve `grade_posted` bildirimi gönderir.

Yanıt `200`: `{ "attempt": ..., "grade": Grade }`

Hatalar: `400 VALIDATION_ERROR` (`path: "scores.0"`), `403`, `404`, `409 NOT_SUBMITTED`, `409 NOT_LATEST_VERSION`

Veritabanı: `assignments.kind`, `quiz_settings`, `quiz_questions`, `quiz_attempts` (ödev silinince silinir), migration `1797700900000_quizzes.sql`.

## Notlar ve geri bildirim

### Notları geri verme

Teams Ödevler / Google Classroom'daki gibi notlar iki aşamalıdır:

1. **Taslak:** eğitmenin kaydettiği yeni not taslaktır (`returnedAt = null`). Öğrenci taslak notu, ölçüt puanlarını ve nota bağlı geri bildirimleri göremez; taslak not öğrencinin ortalamasına, `my-average` yanıtına ve sınıf ortalamasına girmez (taslak notlu ödev notsuz ödev gibi sayılır: `missingCountsAsZero` açıksa 0, kapalıysa hesaba girmez). Bildirim gitmez.
2. **Geri verildi:** `POST /api/submissions/:id/return`, `POST /api/assignments/:id/return-grades` ya da `PUT …/grade` isteğinde `returnNow: true` ile not öğrenciye açılır ve `grade_posted` bildirimi gider.

- Geri verilmiş not yeniden notlanırsa **geri verilmiş kalır** (`returnedAt` değişmez) ve öğrenciye bugünkü gibi yeniden `grade_posted` bildirimi gider. Taslak not yeniden notlanırsa taslak kalır.
- Yalnızca öğrencinin **son teslim sürümündeki** not geri verilebilir.
- Eğitmen ekranları (`GET /api/assignments/:id/submissions`, `grade-stats`, ders istatistiğindeki `gradedCount`/`averagePercent`, not çizelgesi CSV'sindeki ödev hücreleri) taslakları da gösterir. Ortalamalar (`classAverage`, dağılım, CSV'nin `Ortalama` sütunu) yalnızca geri verilmiş notlarla hesaplanır.
- Bu özellikten önce girilmiş tüm notlar geçişte notlandıkları anda geri verilmiş sayılır (`returned_at = graded_at`); doğrudan SQL ile `returned_at` verilmeden eklenen notlar da geri verilmiş sayılır.

### `PUT /api/submissions/:id/grade` — dersin eğitmeni

Not girer ya da günceller. Geç teslim cezası sunucuda hesaplanır; istemci göndermez. Yeni not **taslak** kaydedilir; `returnNow: true` gönderilirse aynı adımda geri verilir. Öğrenciye `notify()` ile bildirim yalnızca not geri verilmiş durumdaysa gider (bkz. [Notları geri verme](#notları-geri-verme)).

İstek: `{ "points": 80, "returnNow": true }` — `returnNow` isteğe bağlı boolean (varsayılan `false`; arayüzde "Kaydet" ve "Kaydet ve geri ver"). `0 ≤ points ≤ maxPoints`, en fazla 2 ondalık. Puan sınırı aşılırsa `400 VALIDATION_ERROR` (`details[].path = "points"`). Ceza `ROUND(points × latePenaltyPercent / 100, 2)` ile hesaplanır; puanlar JSON'da `number` döner. Ceza notlama anında sabitlenir, ödevin politikası sonradan değişirse mevcut notlar yeniden hesaplanmaz.

Yanıt `201` (ilk not) veya `200` (güncelleme):

```json
{ "grade": { "...": "Grade" }, "previousPoints": 60 }
```

`previousPoints` ilk notta `null`'dır; arayüz "güncellendi" etiketini buna göre gösterir.

**Rubrikle notlandırma:** ödevin rubriği varsa `points` yerine (ya da yanında) `rubricScores` gönderilebilir:

```json
{
  "rubricScores": [
    { "criterionId": 5, "points": 40, "comment": "Kullanım senaryoları eksik" },
    { "criterionId": 6, "points": 35.5 }
  ]
}
```

- Rubrikteki **her ölçüt tam bir kez** puanlanmalıdır; `0 ≤ points ≤ ölçüt maxPoints`, en fazla 2 ondalık; `comment` isteğe bağlı (≤ 1000 karakter).
- Not puanı ölçüt puanlarının toplamıdır. `points` de gönderilirse toplamla aynı olmalıdır (`details[].path = "points"`). Geç teslim cezası bu toplam üzerinden aynı kuralla hesaplanır.
- Hatalı ölçüt `details[].path` ile işaretlenir: `rubricScores.0.points`, `rubricScores.1.criterionId`, eksik ölçüt için `rubricScores`. Rubriği olmayan ödevde `rubricScores` gönderilirse `400` (`path = "rubricScores"`).
- Rubrikle girilmiş not daha sonra yalnızca `points` ile güncellenirse ölçüt puanları silinir (`rubricScores: []`).
- Yanıttaki Grade nesnesinde `rubricScores` döner; öğrenci kendi ölçüt puanlarını `GET /api/assignments/:id/my-submissions` ile görür.

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 NOT_LATEST_VERSION`

### `POST /api/submissions/:id/return` — dersin eğitmeni

Teslimin taslak notunu öğrenciye geri verir ve `grade_posted` bildirimi gönderir. Not zaten geri verilmişse hiçbir şey değişmez (`200`, yeni bildirim yok). Gövde yok.

Yanıt `200`: `{ "grade": Grade }` (`rubricScores` ile)

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 NOT_GRADED` (teslim notlanmamış), `409 NOT_LATEST_VERSION`

### `POST /api/assignments/:id/return-grades` — dersin eğitmeni

Ödevdeki taslak notları toplu geri verir; her öğrenciye `grade_posted` bildirimi gider.

İstek (isteğe bağlı): `{ "submissionIds": [88, 91] }` — verilirse yalnızca bu teslimlerin notları (en fazla 1000); verilmezse ödevdeki tüm taslak notlar. Notsuz, zaten geri verilmiş, eski sürüm ya da başka ödeve ait teslimler sessizce atlanır.

Yanıt `200`:

```json
{ "returnedCount": 2, "submissionIds": [88, 91] }
```

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`

### `GET /api/grades/:id/feedback` — dersin eğitmeni, notun sahibi öğrenci

Yanıt `200`, eskiden yeniye:

```json
{
  "items": [
    {
      "id": 14,
      "gradeId": 31,
      "author": { "id": 2, "fullName": "Dr. Ayşe Demir", "role": "instructor" },
      "body": "Kullanım senaryoları eksik.",
      "createdAt": "2026-11-05T10:01:00.000Z"
    }
  ]
}
```

Not taslaksa (geri verilmemişse) öğrenci için `404 NOT_FOUND` döner; eğitmen taslak nota da yorum yazabilir, öğrenci yorumları not geri verilince görür.

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`

### `POST /api/grades/:id/feedback` — dersin eğitmeni, notun sahibi öğrenci

Eğitmen yorum yazar, öğrenci cevap verir. Öğrenci yalnızca geri verilmiş nota yazabilir (taslakta `404`).

İstek: `{ "body": "Kullanım senaryoları eksik." }` — boş olamaz, en fazla 2000 karakter

Yanıt `201`: `{ "feedback": Feedback }` (yukarıdaki öğe biçiminde)

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`

## Raporlar

Ortalama hiçbir tabloda saklanmaz; her istekte `student_course_average` görünümünden hesaplanır. Bu yüzden not, ağırlık ya da ödev listesi değişince sonraki istekte ortalama kendiliğinden günceldir. Ortalamalar **0–100 ölçeğindedir** (her ödevin `finalPoints / maxPoints × 100` değeri ağırlıklandırılır) ve 2 ondalığa yuvarlanır. Hesaba katılacak ödev yoksa `null` döner.

### `GET /api/courses/:id/my-average` — derse kayıtlı öğrenci

```json
{
  "courseId": 3,
  "average": 78.5,
  "classAverage": 71.25,
  "items": [
    {
      "assignmentId": 12,
      "title": "Ödev 1 — Gereksinim Analizi",
      "dueAt": "2026-11-02T20:59:00.000Z",
      "weight": 20,
      "maxPoints": 100,
      "status": "late",
      "grade": { "id": 31, "points": 80, "latePenaltyApplied": 8, "finalPoints": 72 },
      "excused": false,
      "countsInAverage": true
    }
  ]
}
```

- `items`: yalnızca yayındaki ödevler, `dueAt` artan
- `grade`: notlanmamışsa ya da not henüz geri verilmemişse (taslak) `null`
- `status`: `submitted`, `late`, `missing` ya da `excused` (muaf ve teslim yok)
- `countsInAverage`: muaf değilse ve not geri verilmişse ya da ödevde `missingCountsAsZero` açıksa `true`; muaf ödevde her zaman `false`

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`

### `GET /api/courses/:id/stats` — dersin eğitmeni

```json
{
  "studentCount": 42,
  "classAverage": 71.25,
  "assignments": [
    {
      "assignmentId": 12,
      "title": "Ödev 1 — Gereksinim Analizi",
      "dueAt": "2026-11-02T20:59:00.000Z",
      "assignedCount": 42,
      "excusedCount": 0,
      "submittedCount": 38,
      "lateCount": 5,
      "missingCount": 4,
      "submissionRate": 0.9,
      "gradedCount": 30,
      "averagePercent": 74.5
    }
  ],
  "gradeDistribution": [
    { "min": 0, "max": 10, "count": 1 },
    { "min": 90, "max": 100, "count": 6 }
  ],
  "missingSubmissions": [
    {
      "assignmentId": 12,
      "title": "Ödev 1 — Gereksinim Analizi",
      "students": [{ "id": 9, "fullName": "Can Öz", "email": "can.oz@ogr.edu.tr" }]
    }
  ]
}
```

- `assignments`: yayındaki ödevler. `submittedCount` geç teslimleri de içerir; `assignedCount` ödevin atandığı ve muaf tutulmamış öğrenci sayısıdır (atama yoksa `studentCount`); `excusedCount` muaf tutulan öğrenci sayısıdır; `missingCount = assignedCount − submittedCount`, `submissionRate = submittedCount / assignedCount` (2 ondalığa yuvarlanır, `assignedCount` 0 ise `0`)
- `gradeDistribution`: öğrenci ortalamalarının 10'luk aralıklara dağılımı; her zaman 10 aralık döner (`[0,10)`, …, `[90,100]`), boşların `count` değeri `0`'dır. Ortalaması `null` olan öğrenci sayılmaz
- `missingSubmissions`: yalnızca teslim tarihi (ek süre dahil, sunucu saatine göre) geçmiş ödevler için teslim etmeyenler; teslim etmeyeni olmayan ödev listeye girmez
- `returnedCount`: `gradedCount` içinden notu öğrenciye geri verilmiş olanların sayısı
- `gradedCount` / `averagePercent`: son teslimi notlanmış (taslaklar dahil) öğrenci sayısı ve bu notların (ceza sonrası) azami puana göre yüzde ortalaması (2 ondalık); notlu teslim yoksa `null`
- `classAverage`: ortalaması `null` olmayan öğrencilerin (2 ondalığa yuvarlanmış) ortalamalarının ortalaması; öğrenci yoksa `null`

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`

### `GET /api/assignments/:id/grade-stats` — dersin eğitmeni

Ödevin not dağılımı. Her öğrencinin son teslim sürümünün ceza sonrası puanı (`finalPoints`) kullanılır.

```json
{
  "assignmentId": 12,
  "maxPoints": 50,
  "studentCount": 4,
  "submittedCount": 3,
  "gradedCount": 2,
  "points": { "mean": 35, "median": 35, "min": 25, "max": 45, "stdDev": 10 },
  "percent": { "mean": 70, "median": 70, "min": 50, "max": 90, "stdDev": 20 },
  "distribution": [{ "min": 0, "max": 10, "count": 0 }, { "min": 90, "max": 100, "count": 1 }]
}
```

- `points`: puan cinsinden; `percent`: `maxPoints`'e göre yüzde. Not yoksa tüm alanlar `null`. `stdDev` popülasyon standart sapmasıdır
- `distribution`: yüzdelerin 10'luk aralıklara dağılımı, her zaman 10 aralık (`/stats` ile aynı biçim)
- Ödevden muaf tutulan öğrenciler hiçbir sayıma girmez (`studentCount` dahil)

Hatalar: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`

### `GET /api/assignments/:id/similarity?threshold=0.2` — dersin eğitmeni

Benzerlik (intihal) kontrolü: öğrencilerin son teslim dosyaları birbirleriyle karşılaştırılır.

- Metin çıkarılan türler: `pdf`, `docx`, `pptx`, `xlsx`, metin/kod dosyaları (`txt`, `md`, `py`, `js`, …) ve `zip` içindeki metin/kod dosyaları. Diğer türlerde yalnızca birebir aynı dosya (SHA-256) kontrol edilir
- Metin küçük harfe çevrilip kelimelere bölünür; 5 kelimelik parçalar üzerinden `similarity` (Jaccard, `|A∩B| / |A∪B|`) ve `containment` (`|A∩B| / min(|A|,|B|)`, kısa metnin ne kadarının diğerinde geçtiği) hesaplanır. 20 kelimeden kısa metinler karşılaştırılmaz
- `threshold` (0.05–1, varsayılan 0.2): `similarity` veya `containment` bu değerin altındaysa çift listelenmez. Birebir kopyalar her zaman listelenir
- `level`: `high` (birebir kopya, `similarity ≥ 0.5` ya da `containment ≥ 0.8`), `medium` (`similarity ≥ 0.25` ya da `containment ≥ 0.5`), aksi halde `low`
- `pairs` önce birebir kopyalar, sonra `similarity` azalan sırada döner. `sharedPhrases`: ilk öğrencinin metninde ortak geçen en uzun en fazla 3 bölüm (200 karakterle kısaltılır)

```json
{
  "assignmentId": 12,
  "threshold": 0.2,
  "submissionCount": 4,
  "analyzedCount": 3,
  "pairs": [
    {
      "students": [
        { "student": { "id": 7, "fullName": "Ali Yılmaz", "email": "ali@ogr.edu.tr" }, "submissionId": 31, "version": 2, "fileName": "odev.pdf" },
        { "student": { "id": 8, "fullName": "Banu Kaya", "email": "banu@ogr.edu.tr" }, "submissionId": 35, "version": 1, "fileName": "rapor.pdf" }
      ],
      "similarity": 0.8214,
      "containment": 0.9512,
      "exactCopy": false,
      "level": "high",
      "sharedPhrases": ["bağlı listeler dizilere göre ekleme ve silme işlemlerinde"]
    }
  ],
  "skipped": [
    { "student": { "id": 9, "fullName": "Can Öz", "email": "can@ogr.edu.tr" }, "submissionId": 40, "version": 1, "fileName": "ekran.png", "reason": "UNSUPPORTED_TYPE", "message": "…" }
  ]
}
```

- `skipped[].reason`: `UNSUPPORTED_TYPE`, `EXTRACTION_FAILED` (bozuk dosya), `TOO_SHORT`. Bu teslimler yine de birebir kopya kontrolüne girer
- Sonuç saklanmaz; her istekte dosyalardan yeniden hesaplanır. Sonuç bir uyarıdır, karar eğitmenindir

Hatalar: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`

### `GET /api/courses/:id/gradebook.csv` — dersin eğitmeni

Yanıt `200`, `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="CEN317-not-cizelgesi.csv"`.

- Excel'de Türkçe karakterler bozulmasın diye dosya UTF-8 BOM ile başlar
- Ayırıcı `;`, ondalık ayırıcı `,` (Türkçe Excel ayarı)
- Hücrelerde `;`, `"` ya da satır sonu varsa hücre tırnaklanır (`"` → `""`); metin hücresi `=`, `+`, `-`, `@` ile başlıyorsa başına `'` konur (CSV/formül enjeksiyonuna karşı). Satır sonu `\r\n`'dir.
- Satır başına bir öğrenci, ada göre sıralı. Sütunlar: `Ad Soyad;E-posta;<her yayındaki ödevin başlığı>;Ortalama`. Ödev hücresinde `finalPoints` (taslak notlar dahil); notlanmamışsa boş, öğrenci muafsa `Muaf`. `Ortalama` yalnızca geri verilmiş notlarla hesaplanır

```text
Ad Soyad;E-posta;Ödev 1 — Gereksinim Analizi;Ödev 2;Ortalama
Ali Yılmaz;ali.yilmaz@ogr.edu.tr;72;90,5;81,25
```

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND` (JSON hata biçiminde)

## Duyurular

Ders sayfasındaki "Duyurular" bölümü (Teams'teki sınıf kanalı gönderileri gibi). Duyuruyu dersin eğitmeni paylaşır, düzenler, sabitler ve siler; dersin eğitmeni ve derse kayıtlı öğrenciler okur ve yorum yazar. Admin ve derse kayıtsız kullanıcılar `403 FORBIDDEN` alır. Yeni duyuru, derse kayıtlı tüm öğrencilere `announcement` türünde bildirim olarak gider (yalnızca uygulama içi; e-posta gönderilmez, `assignment_published` gibi).

**Announcement**

```json
{
  "id": 5,
  "courseId": 3,
  "title": "Vize tarihi değişti",
  "body": "Vize 12 Aralık'a ertelendi.",
  "isPinned": true,
  "author": { "id": 2, "fullName": "Dr. Ayşe Demir" },
  "commentCount": 2,
  "createdAt": "2026-12-10T10:00:00.000Z",
  "updatedAt": "2026-12-10T10:00:00.000Z"
}
```

| Alan | Kural |
|---|---|
| `title` | Boş olamaz, en fazla 200 karakter |
| `body` | Boş olamaz, en fazla 10000 karakter; satır sonları korunur |
| `isPinned` | İsteğe bağlı, varsayılan `false`. Sabitlenen duyurular listede başta durur |
| `updatedAt` | Yalnızca `title` / `body` değişince güncellenir; sabitleme değiştirmez (arayüz "düzenlendi" gösterir) |

**AnnouncementComment**

```json
{
  "id": 9,
  "announcementId": 5,
  "body": "Hangi salonda?",
  "author": { "id": 7, "fullName": "Ali Yılmaz", "role": "student" },
  "createdAt": "2026-12-10T11:00:00.000Z"
}
```

Yorumlar düzdür (yanıt zinciri yok); `body` boş olamaz, en fazla 2000 karakter.

### `GET /api/courses/:id/announcements` — dersin eğitmeni, kayıtlı öğrenci

Yanıt `200`: `{ "items": [Announcement] }`. Sıralama: önce sabitlenenler, sonra en yeni.

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`

### `POST /api/courses/:id/announcements` — dersin eğitmeni

İstek: `{ "title": "...", "body": "...", "isPinned": false }`. Kayıttan sonra derse kayıtlı öğrencilere `notify()` ile `announcement` bildirimi gider (başlık: `Yeni duyuru (CEN317): <başlık>`, `relatedId`: ders id'si).

Yanıt `201`: `{ "announcement": Announcement }`

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`

### `PATCH /api/announcements/:id` — dersin eğitmeni

İstek: `title`, `body`, `isPinned` alanlarından istenenler; yalnızca gönderilenler değişir.

Yanıt `200`: `{ "announcement": Announcement }`

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`

### `DELETE /api/announcements/:id` — dersin eğitmeni

Duyuru yorumlarıyla birlikte silinir. Yanıt `204`

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`

### `GET /api/announcements/:id/comments` — dersin eğitmeni, kayıtlı öğrenci

Yanıt `200`: `{ "items": [AnnouncementComment] }`, eskiden yeniye.

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND`

### `POST /api/announcements/:id/comments` — dersin eğitmeni, kayıtlı öğrenci

İstek: `{ "body": "..." }` → Yanıt `201`: `{ "comment": AnnouncementComment }`

Hatalar: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`

### `DELETE /api/announcements/:id/comments/:commentId` — yorumun sahibi, dersin eğitmeni

Öğrenci yalnızca kendi yorumunu, eğitmen dersteki her yorumu silebilir. Yanıt `204`

Hatalar: `403 FORBIDDEN`, `404 NOT_FOUND` (yorum yoksa ya da başka duyuruya aitse)

## Materyaller ve konular

Ders sayfasındaki "Materyaller" bölümü (Classroom'daki "Sınıf çalışmaları → Materyal", Moodle'ın haftalık bölümleri gibi). Eğitmen dersi **konulara** ("1. Hafta: Giriş") böler, konulara başlık, açıklama, dış bağlantılar ve dosyalardan oluşan **materyaller** ekler. Ödevler de `topicId` ile bir konuya bağlanabilir. Dersin eğitmeni her şeyi, derse kayıtlı öğrenciler yalnızca **yayındaki** materyalleri görür; admin ve derse kayıtsız kullanıcılar `403 FORBIDDEN` alır. Öğrenci taslak materyale erişmeye çalışırsa `404 NOT_FOUND`.

Materyal ilk kez yayınlandığında (oluştururken `isPublished: true` ya da sonradan `PATCH`) derse kayıtlı öğrencilere `material_posted` bildirimi gider (başlık: `Yeni materyal (CEN317): <başlık>`, `relatedId`: ders id'si; arayüz `/courses/:id#materyaller`'e gider). Yayından kaldırıp yeniden yayınlamak tekrar bildirim göndermez.

**Görüldü takibi:** Öğrenci `GET /api/materials/:id` ile materyali açtığında ya da materyal dosyasını indirdiğinde `material_views` tablosuna yazılır (öğrenci başına bir satır; ilk ve son açılış). Eğitmen listede `viewCount` / `studentCount` görür ("12/30 öğrenci açtı"); yalnızca derse hâlâ kayıtlı öğrenciler sayılır.

**Topic**

```json
{ "id": 3, "courseId": 7, "title": "1. Hafta: Giriş", "position": 0, "createdAt": "2026-12-01T10:00:00.000Z" }
```

**Material**

```json
{
  "id": 10,
  "courseId": 7,
  "topicId": 3,
  "title": "Giriş slaytları",
  "description": "Derse gelmeden okuyun",
  "links": ["https://example.com/video"],
  "position": 0,
  "isPublished": true,
  "publishedAt": "2026-12-10T10:00:00.000Z",
  "author": { "id": 2, "fullName": "Dr. Ayşe Demir" },
  "files": [{ "id": 5, "originalName": "hafta1.pdf", "sizeBytes": 20480 }],
  "createdAt": "2026-12-10T09:00:00.000Z",
  "updatedAt": "2026-12-10T10:00:00.000Z",
  "viewCount": 12,
  "studentCount": 30
}
```

| Alan | Kural |
|---|---|
| `title` | Boş olamaz, en fazla 200 karakter (konu başlığı da aynı) |
| `description` | İsteğe bağlı, en fazla 10000 karakter |
| `links` | En fazla 20 adres; her biri `http://` veya `https://` ile başlayan geçerli URL (`javascript:`, `ftp:` vb. `400`) |
| `topicId` | `null` (konusuz) ya da aynı dersin konusu |
| `position` | Konu içindeki sıra (0'dan). `PATCH` ile verilirse materyal o sıraya taşınır, grup yeniden numaralanır |
| `viewCount`, `studentCount` | **Yalnızca eğitmene** döner |
| `viewedAt` | **Yalnızca öğrenciye** döner: ilk açılış zamanı ya da `null` |

Materyal dosyaları: `pdf`, `pptx`, `ppt`, `docx`, `doc`, `xlsx`, `xls`, `zip`, `png`, `jpg`, `jpeg`, `txt`, `md`, `csv`; en fazla 25 MB. İçerik imzası uzantıyla uyuşmalı ([hata kodları](#dosya-yükleme-hata-kodları-13)).

### `GET /api/courses/:id/topics` — dersin eğitmeni, kayıtlı öğrenci

Yanıt `200`: `{ "items": [Topic] }` (`position`, sonra `id` sırasıyla)

### `POST /api/courses/:id/topics` — dersin eğitmeni

İstek: `{ "title": "1. Hafta: Giriş" }`. Yeni konu en sona eklenir. Yanıt `201`: `{ "topic": Topic }`

### `PATCH /api/topics/:id` — dersin eğitmeni

İstek: `{ "title"?: "...", "position"?: 0 }`. `position` verilirse konu o sıraya taşınır (sondan büyükse sona), dersin konuları 0'dan yeniden numaralanır. Yanıt `200`: `{ "topic": Topic }`

### `DELETE /api/topics/:id` — dersin eğitmeni

Konu silinir; içindeki materyaller ve ödevler konusuz kalır (`topicId: null`). Yanıt `204`

### `GET /api/courses/:id/materials` — dersin eğitmeni, kayıtlı öğrenci

Yanıt `200`: `{ "items": [Material] }` — öğrenciye yalnızca yayındakiler. Sıra: `position`, `id` (arayüz `topicId`'ye göre gruplar).

### `POST /api/courses/:id/materials` — dersin eğitmeni

İstek: `{ "title": "...", "description"?: "", "links"?: [], "topicId"?: null, "isPublished"?: false }`. Materyal konusunun sonuna eklenir. Dosyalar ayrıca yüklenir. Yanıt `201`: `{ "material": Material }`

### `GET /api/materials/:id` — dersin eğitmeni, kayıtlı öğrenci

Öğrenci için materyali "görüldü" olarak işaretler. Yanıt `200`: `{ "material": Material }`

### `PATCH /api/materials/:id` — dersin eğitmeni

İstek: `title`, `description`, `links`, `topicId`, `isPublished`, `position` alanlarından herhangileri. Konusu değişen materyal (`position` verilmediyse) yeni konusunun sonuna gider. Yanıt `200`: `{ "material": Material }`

### `DELETE /api/materials/:id` — dersin eğitmeni

Materyal ve dosyaları (diskten de) silinir. Yanıt `204`

### `GET /api/materials/:id/views` — dersin eğitmeni

Derse kayıtlı tüm öğrenciler; açanlar önce. Yanıt `200`:

```json
{ "items": [{ "student": { "id": 5, "fullName": "Ali Kaya", "email": "ali@ogr.edu.tr" }, "viewedAt": "2026-12-11T10:00:00.000Z", "lastViewedAt": "2026-12-12T09:00:00.000Z" }] }
```

Açmayan öğrencide `viewedAt` ve `lastViewedAt` `null`.

### `POST /api/materials/:id/files` — dersin eğitmeni

`multipart/form-data`, `file` alanı, tek dosya. Yanıt `201`: `{ "file": { "id": 5, "originalName": "hafta1.pdf", "sizeBytes": 20480 } }`

### `DELETE /api/materials/:id/files/:fileId` — dersin eğitmeni

Dosya satırı ve diskteki dosya silinir. Yanıt `204`; dosya bu materyalin değilse `404`.

### `GET /api/files/materials/:fileId` — dersin eğitmeni, kayıtlı öğrenci

Dosyayı orijinal adıyla indirir. Öğrenci için materyal yayında olmalı (değilse `404`); indirme materyali "görüldü" sayar. Başka eğitmen ve kayıtsız öğrenci `403`.

## Yoklama

Ders sayfasındaki "Yoklama" bölümü (Moodle Attendance / Teams ders katılımı gibi). Eğitmen ders için **oturum** açar (tarih-saat, isteğe bağlı başlık: "3. Hafta Ders") ve derse kayıtlı her öğrenciyi **Var / Geç / Yok / İzinli** (`present` / `late` / `absent` / `excused`) olarak, isteğe bağlı notla işaretler. İsterse oturum için **kodla yoklama** açar: öğrenciler kısa kodu girerek kendilerini "Var" işaretler. Yoklama notlara ve ortalamaya **etki etmez**. Veritabanı: `attendance_sessions`, `attendance_records` (oturum + öğrenci başına tek kayıt), `attendance_checkin_attempts`.

**Katılım oranı** = (Var + Geç) / (başlamış oturum sayısı − İzinli) × 100, iki ondalık.

- Yalnızca başlamış oturumlar (`startsAt` ≤ şimdi) sayılır; ileri tarihli oturum orana girmez.
- Başlamış bir oturumda kaydı olmayan (işaretlenmemiş) öğrenci **Yok** sayılır.
- İzinli oturum paydan çıkarılır; payda 0 ise oran `null`.

**Kodla yoklama:** Kod 6 karakterdir (karışması kolay `0/O`, `1/I` yok), düz metin saklanmaz (SHA-256 özeti) ve yalnızca `open-checkin` yanıtında bir kez döner. Varsayılan geçerlilik 10 dakikadır. Kod büyük/küçük harf duyarsızdır, boşluklar yok sayılır. Öğrenci başına oturum başına **5 yanlış deneme** hakkı vardır; sonrasında doğru kod da `429` alır (eğitmen yeni kod açarsa sayaç sıfırlanır). Doğru kod, kaydı olmayan ya da "Yok" olan öğrenciyi "Var" yapar; eğitmenin verdiği Var/Geç/İzinli değiştirilmez.

**AttendanceSession**

```json
{
  "id": 4,
  "courseId": 7,
  "startsAt": "2026-12-10T07:00:00.000Z",
  "title": "3. Hafta Ders",
  "checkinOpen": true,
  "checkinExpiresAt": "2026-12-10T07:10:00.000Z",
  "createdAt": "2026-12-10T06:55:00.000Z",
  "updatedAt": "2026-12-10T07:00:00.000Z"
}
```

`checkinExpiresAt` yalnızca kod açıkken dolu, aksi halde `null`.

| Alan | Kural |
|---|---|
| `startsAt` | ISO 8601 tarih-saat (geçmiş ya da gelecek olabilir) |
| `title` | İsteğe bağlı, en fazla 200 karakter (boşsa arayüz tarihi gösterir) |
| `status` | `present`, `late`, `absent`, `excused` |
| `note` | İsteğe bağlı, en fazla 500 karakter |

### `GET /api/courses/:id/attendance/sessions` — dersin eğitmeni

En yeni oturum önce. Sayılar yalnızca derse hâlâ kayıtlı öğrenciler içindir. Yanıt `200`:

```json
{ "items": [{ "...AttendanceSession": "", "counts": { "present": 20, "late": 2, "absent": 3, "excused": 1, "unmarked": 4 }, "studentCount": 30 }] }
```

### `POST /api/courses/:id/attendance/sessions` — dersin eğitmeni

İstek: `{ "startsAt": "2026-12-10T07:00:00.000Z", "title"?: "3. Hafta Ders" }`. Yanıt `201`: `{ "session": AttendanceSessionDetail }` (aşağıda)

### `GET /api/attendance/sessions/:id` — dersin eğitmeni

Derse kayıtlı tüm öğrenciler (ada göre), işaretlenmemişte `status: null`. Yanıt `200`:

```json
{
  "session": {
    "...AttendanceSession": "",
    "records": [
      { "student": { "id": 5, "fullName": "Ali Kaya", "email": "ali@ogr.edu.tr" }, "status": "late", "note": "10 dk geç", "markedAt": "2026-12-10T07:12:00.000Z", "selfCheckin": false }
    ]
  }
}
```

`selfCheckin`: öğrenci kendini kodla işaretlediyse `true`. Başka eğitmen, öğrenci ve admin `403`; oturum yoksa `404`.

### `PATCH /api/attendance/sessions/:id` — dersin eğitmeni

İstek: `{ "startsAt"?: "...", "title"?: "...", "closeCheckin"?: true }` (en az bir alan). `closeCheckin: true` açık kodu hemen geçersiz kılar. Yanıt `200`: `{ "session": AttendanceSessionDetail }`

### `DELETE /api/attendance/sessions/:id` — dersin eğitmeni

Oturum ve tüm kayıtları silinir. Yanıt `204`

### `PUT /api/attendance/sessions/:id/records` — dersin eğitmeni

Toplu işaretleme (ekle ya da güncelle; gönderilmeyen öğrencilerin kaydı değişmez). İstek:

```json
{ "records": [{ "studentId": 5, "status": "present" }, { "studentId": 6, "status": "excused", "note": "Sağlık raporu" }] }
```

Derse kayıtlı olmayan öğrenci, aynı öğrencinin iki kez gönderilmesi, geçersiz durum ya da boş liste `400 VALIDATION_ERROR`. Yanıt `200`: `{ "session": AttendanceSessionDetail }`

### `POST /api/attendance/sessions/:id/open-checkin` — dersin eğitmeni

İstek: `{ "minutes"?: 10 }` (1–240). Yeni kod üretir (önceki kod geçersiz olur, yanlış deneme sayaçları sıfırlanır). Yanıt `200`:

```json
{ "code": "K7PQ2M", "expiresAt": "2026-12-10T07:10:00.000Z", "session": AttendanceSession }
```

### `POST /api/courses/:id/attendance/check-in` — derse kayıtlı öğrenci

İstek: `{ "code": "k7pq2m" }`. Kod dersin şu an açık oturumlarıyla karşılaştırılır. Yanıt `200`: `{ "session": AttendanceSession, "status": "present", "markedAt": "..." }` (eğitmen önceden Geç/İzinli verdiyse o durum döner).

| Durum | Kod |
|---|---|
| Açık kodlu oturum yok (hiç açılmadı, süresi doldu ya da kapatıldı) | `409 CHECKIN_CLOSED` |
| Kod hatalı (`details[0].message`: kalan deneme hakkı) | `400 INVALID_CODE` |
| 5 yanlış deneme dolmuş | `429 TOO_MANY_ATTEMPTS` |
| Eğitmen, admin, derse kayıtsız öğrenci | `403 FORBIDDEN` |

### `GET /api/courses/:id/attendance/me` — derse kayıtlı öğrenci

Öğrencinin kendi kayıtları (en yeni oturum önce) ve katılım oranı. Yanıt `200`:

```json
{
  "courseId": 7,
  "summary": { "present": 8, "late": 1, "absent": 2, "excused": 1, "unmarked": 1, "rate": 81.82 },
  "checkinOpen": false,
  "items": [{ "session": AttendanceSession, "status": "late", "note": "10 dk geç", "markedAt": "..." }]
}
```

`summary.absent` işaretlenmemiş başlamış oturumları da içerir (`unmarked` ayrıca verilir). İleri tarihli oturumlar listede `status: null` ile görünür ama sayılmaz.

### `GET /api/courses/:id/attendance/report.csv` — dersin eğitmeni

Öğrenci × oturum matrisi (not çizelgesiyle aynı biçim: UTF-8 BOM, `;` ayırıcı, `,` ondalık, formül enjeksiyonuna karşı kaçış). Sütunlar: `Ad Soyad;E-posta;<oturum>...;Var;Geç;Yok;İzinli;Katılım oranı (%)`. Oturum başlığı `Başlık (gg.aa.yyyy ss:dd)` (İstanbul saati; başlık boşsa yalnızca tarih), hücreler `Var` / `Geç` / `Yok` / `İzinli`; işaretlenmemiş hücre boş kalır (başlamışsa oranda Yok sayılır). Dosya adı `<DERSKODU>-yoklama.csv`.

## Rozetler

"Rozetler" (Moodle Badges / Teams-Classroom takdiri). İki tür rozet vardır; rozetler notlara ve ortalamaya **etki etmez**. Veritabanı: `badges` (tanımlar), `user_badges` (verilen rozetler; aynı rozet aynı öğrenciye aynı derste bir kez: `UNIQUE NULLS NOT DISTINCT (badge_id, student_id, course_id)`).

**Sistem rozetleri** (`isSystem: true`, `courseId: null`, `code` dolu) migration ile tanımlanır ve **ders başına** otomatik verilir. Yalnızca yayımlanmış, öğrenciye atanmış ve muaf tutulmadığı ödevler sayılır; grup ödevinde grubun teslimi tüm üyeler için geçerlidir. Bir kez verilen sistem rozeti otomatik geri alınmaz.

| `code` | Ad | Ölçüt |
|---|---|---|
| `early_bird` | Erken Kuş | Derste en az 3 ödevin ilk teslimi son tarihten (ek süre varsa ek süreli tarihten) en az 24 saat önce |
| `on_time` | Zamanında | Süresi dolan hiçbir ödev eksik ya da geç değil (son sürüm `isLate: false`) ve en az 3 ödev zamanında teslim edilmiş |
| `full_marks` | Tam Puan | **Geri verilmiş** bir notta puan − geç cezası ≥ azami puan |
| `regular_attendance` | Düzenli Katılım | Başlamış ve İzinli olmayan en az 5 oturum, katılım oranı ≥ %90 (Yoklama'daki tanım) |
| `peer_helper` | Akran Destekçisi | Derste en az 3 akran değerlendirmesi gönderilmiş |

Hesaplama şu olaylardan sonra ilgili öğrenciler için yapılır: dosya teslimi ve quiz gönderimi, notun geri verilmesi (`grade_posted` bildirimi giden her yer), yoklama işaretleme ve kodla yoklama, akran değerlendirmesi gönderme. Ayrıca `GET /api/badges/me` açılışında öğrencinin tüm dersleri ve `POST /api/courses/:id/badges/recompute` ile dersin tüm öğrencileri yeniden hesaplanır (geriye dönük doldurma). Yeni kazanılan her rozet için öğrenciye `badge_awarded` bildirimi gider (`relatedId` = ders id'si; arayüz `/badges`'e gider).

**Ders rozetleri** (`isSystem: false`, `code: null`) dersin eğitmeni tarafından oluşturulur ve öğrencilere elle (isteğe bağlı notla) verilir, geri alınabilir.

**Badge**

```json
{ "id": 9, "courseId": 7, "code": null, "isSystem": false, "name": "Haftanın Yıldızı", "description": "Derse katkı", "icon": "trophy", "color": "amber", "createdAt": "..." }
```

**BadgeAward**: `{ "student": { "id": 5, "fullName": "Ali" }, "awardedAt": "...", "awardedBy": { "id": 2, "fullName": "Ayşe Hoca" } | null, "note": "Harika sunum" }` (`awardedBy: null` → sistem verdi)

| Alan | Kural |
|---|---|
| `name` | Zorunlu, kırpılır, 1–80 karakter |
| `description` | İsteğe bağlı, en fazla 500 karakter |
| `icon` | `award` (varsayılan), `star`, `trophy`, `medal`, `crown`, `rocket`, `heart`, `lightbulb`, `sparkles`, `target`, `thumbs-up`, `zap`, `book-open`, `flame`, `gem`, `sunrise`, `clock`, `calendar-check`, `handshake` |
| `color` | `indigo` (varsayılan), `emerald`, `amber`, `rose`, `sky`, `violet`, `slate` |
| `note` | İsteğe bağlı, en fazla 500 karakter |

### `GET /api/badges/me` — öğrenci

Önce öğrencinin kayıtlı olduğu derslerin sistem rozetleri hesaplanır. `earned`: tüm kazanılan rozetler (en yeni önce); `locked`: hiçbir derste kazanılmamış sistem rozetleri ve en çok ilerlenen dersteki durum (kayıtlı ders yoksa `progress: null`). Eğitmen/admin `403`. Yanıt `200`:

```json
{
  "earned": [{ "badge": Badge, "course": { "id": 7, "code": "BM101", "name": "Programlama" }, "awardedAt": "...", "awardedBy": null, "note": "" }],
  "locked": [{ "badge": Badge, "progress": { "current": 2, "target": 3, "hint": "2/3 ödev son tarihten en az 24 saat önce teslim edildi", "course": { "id": 7, "code": "BM101", "name": "Programlama" } } }]
}
```

### `GET /api/courses/:id/badges` — dersin eğitmeni, kayıtlı öğrenci

Sistem rozetleri önce, sonra dersin rozetleri. Eğitmen tüm verilenleri (yalnızca derse hâlâ kayıtlı öğrenciler), öğrenci yalnızca kendisininkini görür. Başka roller/kayıtsız `403`, ders yoksa `404`. Yanıt `200`: `{ "items": [{ ...Badge, "awardCount": 3, "awards": [BadgeAward] }] }`

### `POST /api/courses/:id/badges` — dersin eğitmeni

İstek: `{ "name": "Haftanın Yıldızı", "description"?: "", "icon"?: "trophy", "color"?: "amber" }`. Yanıt `201`: `{ "badge": Badge }`

### `PATCH /api/badges/:id` — dersin eğitmeni

Ders rozetinde en az bir alan (`name`, `description`, `icon`, `color`). Yanıt `200`: `{ "badge": Badge }`. Sistem rozetinde `403 SYSTEM_BADGE`.

### `DELETE /api/badges/:id` — dersin eğitmeni

Rozeti ve verilmiş tüm kopyalarını siler. Yanıt `204`. Sistem rozetinde `403 SYSTEM_BADGE`.

### `POST /api/badges/:id/award` — dersin eğitmeni

İstek: `{ "studentIds": [5, 6], "note"?: "Harika sunum" }` (1–500 öğrenci, hepsi derse kayıtlı olmalı; değilse `400`, hiçbiri verilmez). Zaten sahip olanlar atlanır (notu değişmez). Yeni verilenlere `badge_awarded` bildirimi gider. Sistem rozetinde `403 SYSTEM_BADGE`. Yanıt `200`:

```json
{ "awardedStudentIds": [5], "alreadyAwardedStudentIds": [6], "awards": [BadgeAward] }
```

### `DELETE /api/badges/:id/award/:studentId` — dersin eğitmeni

Ders rozetini öğrenciden geri alır. Yanıt `204`; öğrencide rozet yoksa `404`.

### `POST /api/courses/:id/badges/recompute` — dersin eğitmeni

Dersin tüm kayıtlı öğrencileri için sistem rozetlerini yeniden hesaplar. Yanıt `200`: `{ "awarded": [{ "studentId": 5, "code": "early_bird" }] }` (yalnızca yeni verilenler)

## Ders kaynakları ve güncel gelişmeler

Ders sayfasında iki kart: hakemli makale önerileri ve alandaki son gelişmeler. Veri sunucu tarafında ücretsiz, anahtar gerektirmeyen kaynaklardan çekilir; tarayıcı dış sitelere istek atmaz (CSP `connect-src 'self'` korunur).

- **Konu seçimi:** Ders adı Türkçe karakterleri sadeleştirilerek bilinen konularla eşlenir (`api/src/services/insights/topics.js`, ör. "Siber Güvenlik" → `cyber security`, arXiv `cs.CR`). Eşleşme yoksa ders adının kendisi aranır.
- **Makaleler:** Crossref REST API, son 5 yılın özetli dergi makaleleri. İlgiye göre ilk 40 kayıttan editöryal/teşekkür gibi makale olmayanlar ve başlığında konu geçmeyenler elenir, kalanlar atıf sayısına göre sıralanıp ilk 8 gösterilir.
- **Gelişmeler:** Güvenlik derslerinde CISA KEV (aktif istismar edilen açıklar, NVD bağlantısıyla; cisa.gov kapalıysa CISA'nın GitHub yansısı) + arXiv `cs.CR` son çalışmaları; diğer derslerde ilgili arXiv kategorisinin en yeni çalışmaları. Tarihe göre yeniden eskiye.
- **Önbellek:** Bellekte; makaleler 24 saat, gelişmeler 1 saat (`INSIGHTS_ARTICLES_TTL_MS`, `INSIGHTS_DEVELOPMENTS_TTL_MS`). Aynı anda gelen istekler tek dış isteğe birleşir. Dış kaynak hata verirse son kayıt `stale: true` ile döner. Dış istek zaman aşımı 8 sn (`INSIGHTS_TIMEOUT_MS`). `INSIGHTS_DISABLED=true` dış istekleri kapatır. İsteğe bağlı `CROSSREF_MAILTO` Crossref'in "polite pool"una girer.
- **Hata davranışı:** Kaynağa ulaşılamazsa uç yine `200` döner: `items: []`, `unavailable: true`. Ders sayfası bozulmaz.

### `GET /api/courses/:id/articles` — dersin eğitmeni, kayıtlı öğrenci, admin

```json
{
  "topic": "cyber security",
  "sources": ["Crossref"],
  "fetchedAt": "2026-12-18T10:00:00.000Z",
  "stale": false,
  "unavailable": false,
  "items": [
    {
      "id": "doi:10.1016/j.cose.2024.103722",
      "title": "A survey of intrusion detection ...",
      "authors": ["Ada Lovelace", "Alan Turing"],
      "moreAuthors": 0,
      "venue": "Computers & Security",
      "year": 2024,
      "citations": 42,
      "url": "https://doi.org/10.1016/j.cose.2024.103722",
      "source": "Crossref"
    }
  ]
}
```

### `GET /api/courses/:id/developments` — dersin eğitmeni, kayıtlı öğrenci, admin

`kind` güvenlik derslerinde `security`, diğerlerinde `research`. Öğe alanları kaynağa göre değişir: CISA KEV öğelerinde `cve`, `vendor`, `product`, `ransomware`; arXiv öğelerinde `authors`, `category`. Ortak alanlar: `id`, `title`, `summary`, `publishedAt`, `url`, `source`.

```json
{
  "topic": "cyber security",
  "kind": "security",
  "sources": ["CISA KEV", "arXiv"],
  "fetchedAt": "2026-12-18T10:00:00.000Z",
  "stale": false,
  "unavailable": false,
  "items": [
    {
      "id": "cve:CVE-2026-9999",
      "title": "Acme Gateway Remote Code Execution Vulnerability",
      "summary": "...",
      "cve": "CVE-2026-9999",
      "vendor": "Acme",
      "product": "Gateway",
      "publishedAt": "2026-12-17",
      "ransomware": false,
      "url": "https://nvd.nist.gov/vuln/detail/CVE-2026-9999",
      "source": "CISA KEV"
    }
  ]
}
```

Hatalar: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN` (kayıtsız öğrenci, başka eğitmen), `404 NOT_FOUND`

## Takvim ve iCalendar aboneliği

Kullanıcının derslerindeki teslim tarihleri. Öğrenci yalnızca kayıtlı olduğu derslerin **yayındaki** ödevlerini görür; ek süre verilmişse olayın zamanı öğrencinin yeni bitiş tarihidir (`effectiveDueAt`). Eğitmen kendi derslerinin tüm ödevlerini (taslaklar dahil) ve zamanlanmış yayın anlarını (`type: "publish"`) görür. Admin bu uçları kullanamaz (`403`).

### `GET /api/calendar?from=&to=` — öğrenci, eğitmen

`from` / `to`: ISO 8601 (saat dilimi ofsetli). Aralık `[from, to)`; ikisi de isteğe bağlıdır (varsayılan: 31 gün öncesi → 62 gün sonrası), en fazla 400 gün. Olaylar `at` alanına göre sıralıdır.

```json
{
  "from": "2026-11-30T00:00:00.000Z",
  "to": "2027-01-11T00:00:00.000Z",
  "items": [
    {
      "id": "due-12",
      "type": "due",
      "at": "2026-12-24T20:59:00.000Z",
      "assignmentId": 12,
      "courseId": 3,
      "courseCode": "BM101",
      "courseName": "Programlamaya Giriş",
      "title": "Proje raporu",
      "dueAt": "2026-12-22T20:59:00.000Z",
      "effectiveDueAt": "2026-12-24T20:59:00.000Z",
      "isExtended": true,
      "isPublished": true,
      "status": "pending",
      "updatedAt": "2026-12-01T09:00:00.000Z"
    }
  ]
}
```

- Öğrenci olaylarında `status`: `excused` (ödevden muaf), `submitted` (teslim edildi), `late` (geç teslim edildi), `pending` (bekliyor), `overdue` (teslim yok ve süre geçti). `effectiveDueAt` ve `isExtended` yalnızca öğrencide bulunur.
- Eğitmen olaylarında `type`: `due` (teslim tarihi) ya da `publish` (zamanlanmış yayın, `id: "publish-<ödev>"`); ek alanlar `scheduledPublishAt`, `submittedCount` (teslim eden öğrenci sayısı), `studentCount` (kayıtlı öğrenci sayısı). `status` yoktur.

Hatalar: `400 VALIDATION_ERROR` (geçersiz tarih, `to <= from`, 400 günden uzun aralık), `401 UNAUTHORIZED`, `403 FORBIDDEN`

### `GET /api/calendar/export.ics` — öğrenci, eğitmen

Tek seferlik indirme: `text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="odev-takvimi.ics"`. İçerik abonelik akışıyla aynıdır (90 gün öncesi → 365 gün sonrası).

### `GET /api/calendar/feed-token` — öğrenci, eğitmen

```json
{ "active": true, "createdAt": "2026-12-01T10:00:00.000Z", "lastUsedAt": "2026-12-22T06:00:00.000Z" }
```

### `POST /api/calendar/feed-token` — öğrenci, eğitmen

Gizli abonelik bağlantısını oluşturur ya da yeniler; varsa eski bağlantı hemen geçersiz olur. Veritabanında token'ın yalnızca SHA-256 özeti saklanır (`calendar_feed_tokens`), bu yüzden bağlantı **yalnızca bu yanıtta** döner. `url`, `APP_URL` ile kurulur; arayüz aynı kökten sunuluyorsa `window.location.origin + path` kullanır.

`201`:

```json
{
  "url": "https://odev.example.com/api/calendar/feed/3f9c…64 hex….ics",
  "path": "/api/calendar/feed/3f9c…64 hex….ics",
  "createdAt": "2026-12-22T10:00:00.000Z"
}
```

### `DELETE /api/calendar/feed-token` — öğrenci, eğitmen

Aboneliği kapatır (`204`). Bağlantı artık `404` döner.

### `GET /api/calendar/feed/:token.ics` — kimlik doğrulama yok (token URL'dedir)

Google Takvim / Outlook / Apple Takvim'in "URL ile abone ol" özelliği için. `Authorization` başlığı gerekmez. Token 64 karakter onaltılık (256 bit) değerdir; arama özet üzerinden yapılır, düz token karşılaştırılmaz. Token bilinmiyorsa, kullanıcı pasifse ya da admin ise `404 NOT_FOUND`. İstemci başına (Nginx'in yazdığı `X-Real-IP`) 15 dakikada en fazla 120 istek; aşılırsa `429 TOO_MANY_REQUESTS` ve `Retry-After`.

Yanıt RFC 5545'e uygundur: CRLF satır sonları, 75 baytta satır katlama (UTF-8 karakterleri bölünmez), TEXT alanlarında `\\`, `\;`, `\,`, `\n` kaçışları. Zamanlar UTC (`DTSTART:20261224T205900Z`); takvim adı `X-WR-CALNAME`, saat dilimi ipucu `X-WR-TIMEZONE:Europe/Istanbul`, yenileme önerisi `REFRESH-INTERVAL:PT1H`.

- Her ödev için bir `VEVENT`; `UID` ödev başına sabittir: `assignment-<id>@odev-takip` (zamanlanmış yayın: `publish-<id>@odev-takip`). Ödev güncellenince takvimdeki olay aynı UID ile güncellenir.
- `SUMMARY`: `Teslim: <başlık> (<ders kodu>)`; eğitmenin taslakları `[Taslak] ` önekiyle ve `STATUS:TENTATIVE`. `DESCRIPTION` ders adını, öğrenci için durumu / ek süreyi, eğitmen için teslim sayısını ve ödev bağlantısını içerir; `URL` aynı bağlantıdır.

## Dosyalar ve bildirimler (Üye 3)

Bu uçların ayrıntısını Üye 3 netleştirir; yetki kontrolünde aynı `authenticate` / `requireRole` / `AppError` kullanılır.

| Metot | Yol | Rol | Açıklama |
|---|---|---|---|
| POST | `/api/assignments/:id/files` | Dersin eğitmeni | Yönerge dosyası yükleme (`multipart`, `file` alanı) |
| GET | `/api/files/assignments/:fileId` | Dersin eğitmeni, kayıtlı öğrenci | Yönerge dosyasını indirme |
| GET | `/api/files/materials/:fileId` | Dersin eğitmeni, kayıtlı öğrenci | Materyal dosyasını indirme (öğrenci için materyal yayında olmalı) |
| GET | `/api/files/submissions/:fileId` | Dersin eğitmeni, dosyanın sahibi öğrenci, teslimi değerlendirmesi atanmış öğrenci (akran değerlendirmesi) | Teslim dosyasını indirme; başkası `403` |
| GET | `/api/notifications` | Herkes | Kullanıcının bildirimleri |
| PATCH | `/api/notifications/:id/read` | Bildirimin sahibi | Okundu işaretle |
| PATCH | `/api/notifications/read-all` | Herkes | Hepsini okundu işaretle |

İndirme uçları dosyayı `Content-Disposition` başlığında orijinal adıyla akıtır.

### Bildirimler (#24)

**Notification**

```json
{
  "id": 41,
  "kind": "assignment_published",
  "title": "Yeni ödev: Ödev 1 — Gereksinim Analizi",
  "relatedId": 12,
  "isRead": false,
  "readAt": null,
  "createdAt": "2026-10-25T08:00:00.000Z"
}
```

- `kind` ∈ `assignment_published`, `grade_posted`, `deadline_reminder`, `announcement`, `material_posted`, `private_comment`, `badge_awarded`
- `relatedId`: `assignment_published` ve `deadline_reminder` için ödev id'si, `grade_posted` için teslim id'si, `announcement` için ders id'si (arayüz `/courses/:id#duyurular`'a gider), `material_posted` için ders id'si (arayüz `/courses/:id#materyaller`'e gider), `private_comment` için ödev id'si (arayüz öğrenciyi `/assignments/:id`'ye, eğitmeni `/grading/:id`'ye götürür), `badge_awarded` için ders id'si ya da `null` (arayüz öğrenciyi `/badges`'e götürür). Arayüz bildirime tıklanınca buna göre yönlendirir.

`GET /api/notifications?unread=true&page=1&pageSize=20` — en yeni önce, sayfalı. `unread=true` yalnızca okunmamışları döner. Zil rozetindeki sayı için her yanıtta `unreadCount` gelir:

```json
{ "items": [], "page": 1, "pageSize": 20, "total": 0, "unreadCount": 0 }
```

`PATCH /api/notifications/:id/read` → `200 { "notification": Notification }`. Zaten okunmuşsa `readAt` değişmez. Başkasının bildirimi `403 FORBIDDEN`, olmayan `404 NOT_FOUND`.

`PATCH /api/notifications/read-all` → `200 { "updated": 3 }` (okundu yapılan bildirim sayısı)

**Teslim hatırlatması e-postası.** Saatlik iş (`api/src/notifications/cron.js`) bir öğrenciye `deadline_reminder` bildirimi yazdığında aynı öğrenciye e-posta da gönderir: ders, ödev adı, son teslim (Türkiye saati, `MAIL_TIMEZONE`) ve ödev bağlantısı (`APP_URL/assignments/:id`). Bildirimin "aynı ödev için bir kez" kuralı e-postayı da kapsar. `REMINDER_EMAILS_ENABLED=false` yalnızca e-postayı kapatır, uygulama içi bildirim sürer.

## Dosya yükleme hata kodları (#13)

Yükleme uçlarında dosya `multipart/form-data` içinde `file` alanıyla gönderilir. İzinli uzantılar ve azami boyut her ödevin kendi satırından okunur.

| Durum | `error.code` | Ne zaman |
|---|---|---|
| 400 | `FILE_REQUIRED` | İstekte dosya yok |
| 400 | `EMPTY_FILE` | Dosya 0 bayt |
| 400 | `TOO_MANY_FILES` | Birden fazla dosya gönderildi |
| 400 | `UNEXPECTED_FIELD` | Dosya `file` dışında bir alanda |
| 413 | `FILE_TOO_LARGE` | Ödevin boyut limiti aşıldı (mesajda limit yazar: "Dosya en fazla 10 MB olabilir") |
| 415 | `UNSUPPORTED_FILE_TYPE` | Uzantı izinli değil ya da dosyanın içeriği uzantısıyla uyuşmuyor |

## Dosya deposu (#12)

Doğrulanan dosya `createFileStore().save(kind, req.file)` ile `storage/tmp/`'den kalıcı klasöre taşınır. `storage/` web kökünün dışındadır; Nginx sunmaz, dosyalar yalnızca yetkili indirme uçlarından (#19) akıtılır.

```
storage/tmp/<uuid>           doğrulama bekleyen geçici dosya
storage/submissions/<uuid>   öğrenci teslimleri  → submission_files
storage/assignments/<uuid>   yönerge dosyaları   → assignment_files
storage/materials/<uuid>     materyal dosyaları  → material_files
```

`save()` dönüşü, dosya tablolarına yazılacak alanlar:

| Alan | Kolon (önerilen) | Açıklama |
|---|---|---|
| `storedName` | `stored_name` | Diskteki UUID ad |
| `originalName` | `original_name` | Kullanıcının dosya adı; yalnızca veritabanında tutulur, indirmede `Content-Disposition`'a yazılır |
| `ext` | `ext` | Doğrulanmış uzantı (küçük harf) |
| `sizeBytes` | `size_bytes` | Bayt cinsinden boyut |
| `checksum` | `checksum_sha256` | 64 karakter hex SHA-256 |

Dosya satırını yazan transaction başarısız olursa çağıran `remove(kind, storedName)` ile diskteki dosyayı silmelidir.

### Yönerge dosyası ve indirme ayrıntıları (#19)

`POST /api/assignments/:id/files` — yalnızca dersin eğitmeni. Yetki kontrolü dosya okunmadan yapılır; yetkisiz isteğin dosyası diske yazılmaz. Yönerge dosyaları ödevin teslim kurallarına bağlı değildir: imzası doğrulanabilen her tür (`pdf`, `docx`, `zip`, `txt`, ...), en fazla **20 MB**. Bir ödevin birden fazla yönerge dosyası olabilir.

Yanıt `201`: `{ "file": { "id": 4, "originalName": "yonerge.pdf", "sizeBytes": 120334 } }`

Hatalar: `401`, `403 FORBIDDEN`, `404 NOT_FOUND`, ayrıca [dosya yükleme hata kodları](#dosya-yükleme-hata-kodları-13)

`GET /api/files/assignments/:fileId` ve `GET /api/files/submissions/:fileId`:

- Başarılıysa dosyanın kendisi döner (JSON değil): `Content-Disposition: attachment; filename*=UTF-8''<orijinal ad>`, `Cache-Control: private, no-store`.
- Yetkisi olmayan kullanıcı `403 FORBIDDEN` (başkasının dosya id'siyle deneme dahil). Öğrenci için taslak ödevin yönerge dosyası `404`.
- Dosya yoksa (ya da satırı olup diskte yoksa) `404 NOT_FOUND`; geçersiz id `400 VALIDATION_ERROR`.
- Arayüz bu uçları `<a href>` ile değil, token'lı istekle (`responseType: 'blob'`) çağırmalı; `Authorization` başlığı olmadan `401` döner.

## Katmanlar arası fonksiyonlar

Bu imzalar katmanların birbirine söz verdiği noktalardır; değişecekse önce gruba haber verilir. `db` / `tx` parametresi `query(text, params)` metodu olan herhangi bir `pg` nesnesidir (`pool` ya da `pool.connect()` ile alınmış, transaction içindeki client).

### `checkDeadline(db, assignmentId, studentId, now = new Date())` — Üye 2 → Üye 3

`api/src/services/deadline.js`

- Teslim kabul edilebiliyorsa `{ allowed: true, isLate: boolean, dueAt: Date }` döner. `dueAt`, ek süre varsa onun bitiş tarihidir (grup ödevinde grubun üyelerine verilmiş ek sürelerin en geç olanı).
- Süre (ve `penalty` politikasında geç teslim penceresi) dolmuşsa `AppError(403, 'DEADLINE_PASSED', 'Teslim süresi doldu')` fırlatır.
- Ödev yoksa ya da yayında değilse `AppError(404, 'NOT_FOUND', ...)` fırlatır.
- Yalnızca sunucu saatine bakar; `now` parametresi sadece testlerde saati sabitlemek içindir, uçlardan istemci saati geçirilmez.
- Yükleme hattı tarafından iki kez çağrılır: istek geldiğinde (dosya okunmadan) ve kayıt yazılmadan hemen önce.

### `createSubmission(tx, { assignmentId, studentId, isLate, groupId = null })` — Üye 2 → Üye 3

`api/src/services/submissions.js`

- `tx` çağıran tarafın açtığı transaction'daki client'tır; fonksiyon `BEGIN` / `COMMIT` / `ROLLBACK` yapmaz. Üye 3 dosya satırını (`submission_files`) aynı transaction'da ekler, hata olursa geri alır ve diskteki dosyayı siler.
- Yeni sürüm numarasını `MAX(version) + 1` ile alır (aynı öğrencinin eşzamanlı iki yüklemesi kilitle sıraya sokulur) ve `submissions` satırını ekler.
- `groupId` verilirse (grup ödevi) teslim gruba yazılır; sürüm grup başına numaralanır ve kilit grup başınadır.
- Döner: `{ id, version, isLate, submittedAt, groupId }`.

### `notify(userIds, kind, title, relatedId)` — Üye 3 → Üye 2

`api/src/notifications/notify.js`

- `userIds`: alıcı kullanıcı id dizisi (boş dizi geçerli, hiçbir şey yapmaz)
- `kind`: `assignment_published`, `grade_posted`, `deadline_reminder`, `announcement`, `material_posted`, `private_comment`, `badge_awarded`
- `relatedId`: ilgili ödev id'si (`assignment_published`, `deadline_reminder`, `private_comment`), teslim id'si (`grade_posted`) ya da ders id'si (`announcement`, `material_posted`, `badge_awarded`)
- Asla hata fırlatmaz; bildirim başarısız olsa da ana işlem geri alınmaz. Üye 2 bu fonksiyonu kendi transaction'ı **commit edildikten sonra** çağırır.

### Middleware ve yardımcılar — Üye 2 → Üye 3

`api/src/middleware/`

| Ad | Ne yapar |
|---|---|
| `authenticate` | `Authorization: Bearer` token'ını doğrular, kullanıcıyı veritabanından okur, pasifse `401`. `req.user = { id, email, fullName, role }` |
| `requireRole(...roles)` | `req.user.role` listede değilse `403 FORBIDDEN`. Örnek: `requireRole('instructor')` |
| `requireCourseInstructor` | Yoldaki ders/ödevin eğitmeni `req.user` değilse `403`, kaynak yoksa `404` |
| `requireEnrollment` | `req.user` yoldaki derse/ödeve kayıtlı öğrenci değilse `403`, kaynak yoksa `404` |
| `validate({ body, query, params })` | zod şemalarıyla doğrular, hatada `400 VALIDATION_ERROR` + `details` |
| `errorHandler` | En sonda bağlanır; `AppError`'ı ortak biçime, diğer her şeyi `500 INTERNAL_ERROR`'a çevirir |

`AppError(status, code, message)` `api/src/errors.js` içindedir; tüm katmanlar hata fırlatırken bunu kullanır.
