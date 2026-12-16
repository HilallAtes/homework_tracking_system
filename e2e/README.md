# Uçtan uca testler (Playwright)

`docs/is-bolumu.pdf` §3.5'teki 10 senaryo. Testler **çalışan yığına** karşı, Nginx üzerinden koşar (gerçek veritabanı, seed hesapları).

```bash
docker compose up -d --build --wait   # depo kökünde
cd e2e
npm ci
npm run test:api                      # tarayıcısız senaryolar
npx playwright install chromium       # bir kez
npm run test:ui                       # arayüz senaryoları (derlenmiş web/)
```

Başka bir adrese karşı: `E2E_BASE_URL=https://odev.ornek.edu.tr npm run test:api`

| Proje | Dosyalar | Ne test eder |
|---|---|---|
| `api` | `tests/*.api.spec.js` | API ve Nginx davranışı; tarayıcı gerekmez |
| `ui` | `tests/*.ui.spec.js` | Arayüz akışları (derlenmiş `web/`, `data-testid` seçicileri); `npx playwright install chromium` gerekir |

| Dosya | Senaryolar |
|---|---|
| `tests/scenarios.api.spec.js` | 8 (storage doğrudan sunulmuyor), 10 (seed hesaplarıyla giriş), Nginx başlıkları ve gövde limiti |
| `tests/upload.ui.spec.js` | 1, 3 ve 6'nın ekran tarafı: arayüzden geçerli yükleme, 415 mesajı, süre dolunca yükleme alanının kilitlenmesi |
| `tests/submissions.api.spec.js` | 1 (teslim → not → ortalama), 2–5 (415/415/413/400), 6 (süresi dolmuş ödev 403), 7 (başkasının dosyası 403), 9 (not güncellenince ortalama değişir) |

Teslim senaryoları seed derslerine dokunmaz: her biri eğitmen hesabıyla yeni bir ders ve ödev açar, `studentB` ve `studentC` katılma koduyla kaydolur. Bu yüzden aynı yığına karşı tekrar tekrar çalıştırılabilir. Senaryo 6 birkaç saniye sonra dolan bir ödev açıp bekler (~6 sn).

Seed hesapları ve hangi derse kayıtlı oldukları `tests/helpers.js`'te.
