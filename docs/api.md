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
