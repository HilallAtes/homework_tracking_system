# API Sözleşmesi

1. hafta sonunda üç kişi birlikte doldurur. Her uç için: yol, metot, rol, istek gövdesi, yanıt gövdesi, hata kodları.

Ortak hata biçimi:

```json
{ "error": { "code": "FILE_TOO_LARGE", "message": "..." } }
```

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
