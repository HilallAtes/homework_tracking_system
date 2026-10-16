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

## Çalışma kuralları

- `main` dalına doğrudan push atılmaz. Herkes kendi dalını açar: `fe/...`, `be/...`, `ops/...`
- İş bitince `main`'e PR açılır; repo sahibi (@HilallAtes) onaylayınca birleştirilir.
- Dal adı issue numarasını taşır: `be/10-auth-jwt`, `fe/8-login`, `ops/5-docker`
- API değişiklikleri önce `docs/api.md`'de yazılır, gruba haber verilir.

```bash
git checkout -b be/10-auth-jwt
git push -u origin be/10-auth-jwt
gh pr create --base main
```

## Kim ne yaptı

_Teslimden önce doldurulacak._
