# Uçtan uca testler (Playwright)

`docs/is-bolumu.pdf` §3.5'teki 10 senaryo. Testler **çalışan yığına** karşı, Nginx üzerinden koşar (gerçek veritabanı, seed hesapları).

```bash
docker compose up -d --build --wait   # depo kökünde
cd e2e
npm ci
npm run test:api                      # tarayıcısız senaryolar
```

Başka bir adrese karşı: `E2E_BASE_URL=https://odev.ornek.edu.tr npm run test:api`

| Proje | Dosyalar | Ne test eder |
|---|---|---|
| `api` | `tests/*.api.spec.js` | API ve Nginx davranışı; tarayıcı gerekmez |
| `ui` | `tests/*.ui.spec.js` | Arayüz akışları; `web/` derlenince (#2) eklenecek, `npx playwright install chromium` gerekir |

Henüz yazılmamış uçlara bağlı senaryolar `test.fixme` ile işaretli; başlığın sonunda hangi issue'ları beklediği yazar (`[#16, #18]`). Raporda "skipped" görünürler. Uç gelince `fixme` kaldırılıp gövde yazılır.

Seed hesapları ve hangi derse kayıtlı oldukları `tests/helpers.js`'te.
