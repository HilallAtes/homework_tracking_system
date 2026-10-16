# Homework Tracking System (CEN317 — Proje 32)

Eğitmenlerin ödev yükleyebildiği, öğrencilerin dosya teslim ettiği, notlandırma ve geri bildirim alabildiği web tabanlı akademik takip sistemi.

**Zorunlu şartlar:** dosya format/boyut kısıtı (sunucu tarafı), deadline sonrası teslimin otomatik engellenmesi, dinamik not ortalaması.

## Ekip ve iş bölümü

| Üye | Katman | Klasörler |
|---|---|---|
| Üye 1 | Frontend | `web/` |
| Üye 2 | Backend | `api/src/routes`, `services`, `middleware`, `db/` |
| Üye 3 | Entegrasyon / Sunucu | `api/src/files`, `api/src/notifications`, `nginx/`, `e2e/`, `docker-compose.yml`, `.github/workflows` |

Ayrıntılı iş bölümü: [docs/is-bolumu.pdf](docs/is-bolumu.pdf)

## Çalışma kuralları

- `main` dalına doğrudan push atılmaz. Herkes kendi dalını açar: `fe/...`, `be/...`, `ops/...`
- İş bitince `main`'e PR açılır; repo sahibi (@HilallAtes) onaylayınca birleştirilir.
- API değişiklikleri önce `docs/api.md`'de yazılır, gruba haber verilir.

```bash
git checkout -b be/auth-jwt
git push -u origin be/auth-jwt
gh pr create --base main
```

## Kim ne yaptı

_Teslimden önce doldurulacak._
