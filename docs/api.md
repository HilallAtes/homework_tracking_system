# API Sözleşmesi

1. hafta sonunda üç kişi birlikte doldurur. Her uç için: yol, metot, rol, istek gövdesi, yanıt gövdesi, hata kodları.

Ortak hata biçimi:

```json
{ "error": { "code": "FILE_TOO_LARGE", "message": "..." } }
```
