# Sunum ve demo akışı (#35)

Hedef: üç zorunlu şartın her birini canlı göstermek; her şart en az iki kişinin işiyle (arayüz + arka uç) görünür. Toplam ~15 dk demo + sorular.

## Hazırlık (sunumdan önceki gün)

- [ ] Demo ortamı: yayındaki adres (#30) ya da yerelde `docker compose up --build --wait`. Yedek olarak ikinci bir makinede de yerel kurulum hazır.
- [ ] Seed verisi taze: API her açılışta seed'i çalıştırır; gerekirse `docker compose restart api`
- [ ] Üç tarayıcı profili / gizli pencere: **eğitmen** (`ayse.demir@ogr.edu.tr`), **öğrenci A** (`ali.yilmaz@ogr.edu.tr`), **öğrenci B** (`can.oz@ogr.edu.tr`). Şifre `gizli1234`.
- [ ] Masaüstünde demo dosyaları: `odev.pdf` (geçerli, < 10 MB), `notlar.txt`, `virus.pdf` (adı değiştirilmiş bir `.exe`), sınırın üstünde bir `buyuk.pdf`
- [ ] `docs/screenshots/` hazır: canlı demo aksarsa ekran görüntüleriyle devam edilir
- [ ] `scripts/smoke-test.sh <adres>` sunumdan 1 saat önce yeşil

## Akış

| # | Süre | Kim | Ne gösterilir | Zorunlu şart |
|---|---|---|---|---|
| 1 | 1 dk | Hilal | Mimari: React → Nginx → Express → PostgreSQL, `docker compose up` ile tek komutta kurulum ([integration.md](integration.md)) | — |
| 2 | 2 dk | Orkan | Eğitmen: ders → yeni ödev (izinli uzantı: pdf, en fazla 10 MB, teslim tarihi 3 dk sonrası, geç teslim kapalı) → yayınla. Öğrenci A'da bildirim zili | — |
| 3 | 3 dk | Hilal | Öğrenci A: `notlar.txt` → 415, `virus.pdf` → 415 "içerik uyuşmuyor", `buyuk.pdf` → 413, `odev.pdf` → başarılı. Sunucu tarafında imza kontrolü ve ödev bazlı limit anlatılır | **1** |
| 4 | 3 dk | İsmail | Geri sayımın sunucu saatine bağlı olduğu (`GET /api/time`); süre dolunca öğrenci B'de yükleme alanı kilitlenir; API'ye doğrudan istek de `403 DEADLINE_PASSED`. Ek süre modalıyla öğrenci B'ye süre tanınınca yükleme açılır | **2** |
| 5 | 3 dk | İsmail + Orkan | Eğitmen öğrenci A'ya 60 verir → karnede ortalama; not 90'a çıkarılır → sayfa yenilenince ortalama değişir. Ortalamanın hiçbir tabloda saklanmadığı (`student_course_average` VIEW'i) | **3** |
| 6 | 1 dk | Orkan | Eğitmen panosu (teslim oranı, not dağılımı), CSV indirme, 375 px mobil görünüm | — |
| 7 | 1 dk | Hilal | Güvenlik: öğrenci B, öğrenci A'nın dosya id'siyle indirme → 403; `/storage/...` → 404. CI: her PR'da API, arayüz ve uçtan uca testler | — |
| 8 | 1 dk | Hepsi | Kim ne yaptı (README), sorular | — |

Adım 4 için ödevin teslim tarihi adım 2'de 3 dk sonrasına kurulur; adım 3 bitince süre dolmuş olur. Aksarsa seed'deki **CEN317 · Ödev 1 — Gereksinim Analizi** kullanılır: teslim tarihi bir hafta önce geçmiş (geç teslim penceresi de dolmuş), öğrenci B'de yükleme kapalı; `elif.sahin@ogr.edu.tr`'ye ek süre tanınmış, onda yükleme açık.

## Olası sorular

- **Saat istemcide değiştirilirse?** Karar sunucuda verilir; istemci saati yalnızca sayacın görüntüsü için ve o da `GET /api/time` ile hizalanır.
- **Büyük dosya yüklenirken süre dolarsa?** Deadline iki kez kontrol edilir: istek gelince ve kayıttan hemen önce, transaction içinde. İkincisi düşerse dosya diskten silinir ([integration.md](integration.md), "Teslim yükleme hattı").
- **Uzantıyı değiştirmek yetmez mi?** Hayır, dosyanın ilk baytlarındaki imza okunur (`file-type`).
- **Ortalama neden saklanmıyor?** Not, ağırlık ya da ödev değişince güncellemeyi unutma riski yok; VIEW her okumada hesaplar.
- **Dosyalar nerede?** Web kökü dışında, UUID adıyla; yalnızca yetki kontrollü uçtan indirilir, Nginx sunmaz.

## Prova

- [ ] Akış baştan sona bir kez, süre tutularak denendi (hedef ≤ 15 dk)
- [ ] Her kişi kendi adımını yedek makinede de deneyebiliyor
- [ ] Projeksiyon çözünürlüğünde (1280×720) ekranlar okunuyor
