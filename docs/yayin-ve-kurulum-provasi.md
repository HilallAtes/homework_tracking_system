# Yayına alma ve kurulum provası (#30, #34)

Komutların ayrıntısı README'deki "Kurulum" ve "Sunucuya yayına alma" bölümlerinde. Bu belge sırayla işaretlenecek kontrol listesidir.

## 1. Boş makinede kurulum provası (#34)

Tek komut: depoyu geçici bir klasöre sıfırdan klonlar, `.env.example`'dan `.env` oluşturur, `docker compose up --build --wait` ile kaldırır, hızlı kontrolü ve uçtan uca testleri koşar, sonra her şeyi siler.

```bash
scripts/clean-install.sh            # main
KEEP=1 scripts/clean-install.sh     # bitince yığını açık bırak (elle bakmak için)
```

Gerekenler: git, Docker (compose v2), Node.js 20, curl; 8080 portu boş.

Prova, projeyi daha önce hiç çalıştırmamış bir makinede (ya da temiz bir sanal makinede) yapılmalı:

- [ ] `scripts/clean-install.sh` "Kurulum provası başarılı" ile bitti
- [ ] Süre not edildi (README'ye yazılabilir)
- [ ] `KEEP=1` ile açıp tarayıcıda http://localhost:8080 → seed hesaplarıyla giriş (öğrenci, eğitmen, admin)
- [ ] README'deki adımlar dışında hiçbir şey yapılmadı; yapıldıysa README'ye eklendi

## 2. Sunucuya yayına alma (#30)

### Hazırlık
- [ ] Linux sunucu (VPS / okul sunucusu), Docker ve compose v2 kurulu
- [ ] Alan adının A kaydı sunucunun IP'sine yönlendi (`dig +short odev.ornek.edu.tr`)
- [ ] Güvenlik duvarında yalnızca 22, 80, 443 açık (`ufw allow 22,80,443/tcp`)

### Kurulum
- [ ] `git clone ... /srv/odev-takip && cd /srv/odev-takip && cp .env.example .env`
- [ ] `.env`: `POSTGRES_PASSWORD` ve `JWT_SECRET` güçlü değerlerle değişti (`openssl rand -hex 32`), `SERVER_NAME` alan adı
- [ ] `DATABASE_URL`'deki şifre `POSTGRES_PASSWORD` ile aynı
- [ ] Sunumdan sonra herkese açık kalacaksa `SEED_PASSWORD` de değişti
- [ ] İlk sertifika: README'deki `certbot certonly --standalone` komutu (80 portu boşken)
- [ ] `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`

### Doğrulama
- [ ] `scripts/smoke-test.sh https://odev.ornek.edu.tr` hepsi ✓ (HTTPS yönlendirmesi, HSTS, sertifika tarihi dahil)
- [ ] `E2E_BASE_URL=https://odev.ornek.edu.tr npm test` (`e2e/` içinde)
- [ ] Veritabanı ve API dışarı kapalı: başka makineden `nc -zv <ip> 5432` ve `nc -zv <ip> 3000` bağlanamıyor
- [ ] Telefonda (mobil veri) site açılıyor, öğrenci olarak dosya yüklenebiliyor

### Bakım
- [ ] Sertifika yenileme crontab'da (README: "Sertifika yenileme")
- [ ] Günlük yedek crontab'da (README: "Yedekleme"), ilk yedek elle alındı: `COMPOSE="docker compose -f docker-compose.yml -f docker-compose.prod.yml" scripts/backup.sh`
- [ ] Geri yükleme bir kez denendi: `scripts/restore.sh backups/<tarih>`

## Hızlı kontrol neye bakar?

`scripts/smoke-test.sh [adres]` (CI'daki `docker` job'ı da bunu koşar):

| Kontrol | Beklenen |
|---|---|
| `/health` | `{"status":"ok","db":"ok"}` |
| `/`, `/login` | 200, derlenmiş React (`<div id="root">`) |
| Güvenlik başlıkları | `nosniff`, `X-Frame-Options: DENY`, CSP |
| `/storage/...`, `/.env`, `/.git/config` | 404 |
| `/api/auth/me` tokensız | 401 |
| Seed girişleri (admin, eğitmen, öğrenci) | 200 |
| Yalnızca `https://` adreste | HTTP → HTTPS 301, HSTS, sertifika bitiş tarihi |
