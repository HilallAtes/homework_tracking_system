#!/bin/sh
# Yedek alır: veritabanı dökümü + storage (yüklenen dosyalar).
#   scripts/backup.sh                 → backups/<tarih>/
#   scripts/backup.sh /yedek/klasoru  → /yedek/klasoru/<tarih>/
#   KEEP=14 scripts/backup.sh         → en yeni 14 yedek kalır, eskiler silinir (varsayılan 7)
# Yayın ortamında: COMPOSE="docker compose -f docker-compose.yml -f docker-compose.prod.yml" scripts/backup.sh
# Günlük çalıştırmak için crontab: 0 3 * * * cd /srv/odev-takip && scripts/backup.sh >> backups/backup.log 2>&1
set -eu

cd "$(dirname "$0")/.."
COMPOSE=${COMPOSE:-docker compose}
ROOT=${1:-backups}
KEEP=${KEEP:-7}
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DEST="$ROOT/$STAMP"

mkdir -p "$DEST"

# Kullanıcı adı ve veritabanı adı db konteynerinin kendi ortamından okunur
$COMPOSE exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner' > "$DEST/db.dump"

# storage volume'u api konteynerinde /app/storage altında; tmp/ (yarım yüklemeler) alınmaz
$COMPOSE exec -T api tar -C /app/storage --exclude=./tmp -czf - . > "$DEST/storage.tar.gz"

# Bütünlük kontrolü: döküm okunabiliyor mu, arşiv açılabiliyor mu
$COMPOSE exec -T db pg_restore --list < "$DEST/db.dump" > /dev/null
tar -tzf "$DEST/storage.tar.gz" > /dev/null
(cd "$DEST" && sha256sum db.dump storage.tar.gz > SHA256SUMS)

echo "Yedek alındı: $DEST ($(du -sh "$DEST" | cut -f1))"

# Eski yedekleri temizle (yalnızca bu betiğin oluşturduğu tarih adlı klasörler)
ls -1d "$ROOT"/[0-9]*T[0-9]*Z 2>/dev/null | sort -r | tail -n +$((KEEP + 1)) | while read -r old; do
  rm -rf "$old"
  echo "Eski yedek silindi: $old"
done
