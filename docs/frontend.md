# Frontend (web/)

React 18 + Vite 5 + Tailwind 3 ile yazılmış tek sayfa uygulama. Tüm istekler `docs/api.md` sözleşmesine göre `web/src/api/client.js` üzerinden gider; sahte (mock) veri katmanı yoktur.

## Çalıştırma

Backend'in ayakta olması gerekir (`docker compose up -d db api` ya da `cd api && npm run dev`).

```bash
cd web
npm ci
npm run dev        # http://localhost:5173 — /api istekleri http://localhost:3000'e yönlenir
```

| Ortam değişkeni | Varsayılan | Açıklama |
|---|---|---|
| `VITE_API_URL` | `/api` | API adresi. Boşsa aynı kökteki `/api` kullanılır (Nginx ve Vite proxy) |
| `VITE_PROXY_TARGET` | `http://localhost:3000` | Yalnızca `npm run dev`: `/api` isteklerinin yönlendirileceği API |

Üretimde `docker compose up -d --build` Nginx imajı içinde `npm run build` çalıştırır; derlenmiş dosyalar `/`, API `/api` altından sunulur.

## Komutlar

| Komut | Ne yapar |
|---|---|
| `npm run dev` | Geliştirme sunucusu |
| `npm run build` | `dist/` içine üretim derlemesi |
| `npm run lint` | ESLint (React + hooks kuralları) |
| `npm run format` / `format:check` | Prettier ile biçimlendir / denetle |
| `npm test` | Vitest bileşen testleri (jsdom) |

CI (`.github/workflows/ci.yml`) `npm ci`, `npm run lint`, `npm test`, `npm run build` adımlarını çalıştırır.

## Ekranlar ve roller

Roller `docs/api.md`'deki gibidir: `student`, `instructor`, `admin`. Rol bazlı rotalar `ProtectedRoute` ile korunur; rolü uymayan kullanıcı adres çubuğundan başka rolün sayfasını açarsa 403 sayfası görür (`pages/Forbidden.jsx`). Token geçersizse (`401`) oturum kapanır ve giriş ekranı açılır; giriş yapınca kaldığı sayfaya (sorgu parametreleriyle) döner.

| Rota | Rol | Ekran | Kullanılan uçlar |
|---|---|---|---|
| `/login`, `/register` | misafir | Giriş, öğrenci kaydı | `POST /auth/login`, `POST /auth/register` |
| `/courses` | hepsi | Ders listesi; öğrenci kodla katılır, eğitmen ders açar | `GET/POST /courses`, `POST /courses/join` |
| `/courses/:id` | hepsi | Ders ayrıntısı: ödevler, öğrenciler; eğitmen ödev oluşturur/düzenler/yayınlar/siler, yönerge dosyası ekler, CSV indirir | `GET /courses/:id`, `/assignments`, `/students`, `PATCH/DELETE /assignments/:id`, `/publish`, `/files`, `gradebook.csv` |
| `/assignments/:id` | öğrenci | Ödev ayrıntısı: sunucu saatine hizalı geri sayım, sürükle-bırak yükleme (ilerleme, iptal), durum rozeti, teslim geçmişi, not ve geri bildirim | `GET /assignments/:id`, `GET /time`, `POST /assignments/:id/submissions`, `GET /my-submissions`, `/grades/:id/feedback` |
| `/report` | öğrenci | Karne: ders bazında ağırlıklı ortalama ve sınıf ortalaması | `GET /courses/:id/my-average` |
| `/dashboard` | eğitmen | Pano: teslim oranları, not dağılımı, teslim etmeyenler, CSV | `GET /courses/:id/stats` |
| `/grading`, `/grading/:id` | eğitmen | Notlandırma: öğrenci başına son sürüm, not girme, ek süre, geri bildirim, filtre | `GET /assignments/:id/submissions`, `PUT /submissions/:id/grade`, `POST /extensions` |
| `/notifications` | hepsi | Bildirim merkezi; üst menüde zil ve okunmamış sayısı | `GET /notifications`, `PATCH /:id/read`, `PATCH /read-all` |
| `/admin/users` | admin | Kullanıcılar: arama, rol/durum filtresi, rol atama, pasifleştirme | `GET /admin/users`, `PATCH /role`, `PATCH /status` |

## Önemli davranışlar

- **Sunucu saati:** Ödev ekranı açılırken `GET /api/time` ile istemci–sunucu farkı ölçülür; geri sayım bu farkla işler. İstemci saati değiştirilse de sayaç sunucuya göre doğrudur. Son karar yine sunucudadır: süre geçmişse yükleme `403 DEADLINE_PASSED` döner ve alan kilitlenir.
- **Yükleme hataları:** Uzantı ve boyut yüklemeden önce istemcide de denetlenir. Sunucudan gelen `413`, `415`, `403` ve `DEADLINE_PASSED` için ayrı Türkçe mesajlar gösterilir. Yükleme sırasında "İptal" ile istek kesilir.
- **Hata biçimi:** Sunucunun `{ error: { code, message, details } }` yanıtındaki `message` gösterilir; form alanı hataları (`details`) ilgili alanın altına yazılır.
- **Dosya indirme:** Yönerge, teslim ve CSV dosyaları `Authorization` başlığı gerektirdiği için blob olarak indirilir.

## Testler

`web/src/test/` altında 20 Vitest testi:

| Dosya | Kapsam |
|---|---|
| `FileUploadProgress.test.jsx` | Uzantı/boyut reddi, 413/415/403/DEADLINE_PASSED mesajları, kilit, ilerleme, iptal |
| `CountdownTimer.test.jsx` | Kalan süre gösterimi, süre bitince kilit, sunucu saati farkı, ek süre |
| `ProtectedRoute.test.jsx` | Oturumsuz yönlendirme, yanlış rolde 403 sayfası, doğru rol |
| `GradeForm.test.jsx` | Puan aralığı ve ondalık, sunucuya gitmeyen hatalı puan, "güncellendi" etiketi, sunucu hatası |
| `client.test.js` | Ortak hata biçiminin okunması |

Playwright senaryoları için önemli öğelerde `data-testid` vardır (ör. `login-email`, `upload-input`, `upload-submit`, `countdown`, `grade-input`, `notification-bell`, `notification-count`).

Mobil uyum: tüm ekranlar 375 px genişlikte yatay kaydırma olmadan açılır (her rol için kontrol edildi). Geniş tablolar kendi kutusunda kayar.

## Ekran görüntüleri

| | |
|---|---|
| Giriş ![](screenshots/giris.png) | Öğrenci — ödev ayrıntısı ![](screenshots/ogrenci-odev.png) |
| Öğrenci — karne ![](screenshots/ogrenci-karne.png) | Öğrenci — bildirimler ![](screenshots/ogrenci-bildirimler.png) |
| Eğitmen — ders ve ödevler ![](screenshots/egitmen-ders.png) | Eğitmen — notlandırma ![](screenshots/egitmen-notlandirma.png) |
| Eğitmen — pano ![](screenshots/egitmen-pano.png) | Admin — kullanıcılar ![](screenshots/admin-kullanicilar.png) |
| Mobil — ödev ayrıntısı ![](screenshots/mobil-ogrenci-odev.png) | Mobil — menü ![](screenshots/mobil-menu.png) |

## Bilinen eksik

Öğrenci dosya yükleme ucu `POST /api/assignments/:id/submissions` (#18, Hilal) henüz yok. Arayüz hazır; uç eklenince ek değişiklik gerekmeden çalışır. O zamana kadar yükleme `404` döner.
