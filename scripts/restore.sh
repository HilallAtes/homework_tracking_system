#!/bin/sh
# backup.sh ile alınmış bir yedeği geri yükler. MEVCUT VERİTABANI VE DOSYALAR SİLİNİR.
#   scripts/restore.sh backups/20261101T030000Z
set -eu

cd "$(dirname "$0")/.."
COMPOSE=${COMPOSE:-docker compose}
SRC=${1:?Kullanım: scripts/restore.sh <yedek klasörü>}

(cd "$SRC" && sha256sum -c --quiet SHA256SUMS)

printf "%s yedeği geri yüklenecek; mevcut veritabanı ve dosyalar silinecek. Devam? [e/H] " "$SRC"
read -r answer
[ "$answer" = "e" ] || { echo "İptal edildi."; exit 1; }

$COMPOSE exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --single-transaction' < "$SRC/db.dump"
$COMPOSE exec -T api sh -c 'find /app/storage -mindepth 1 -maxdepth 1 ! -name tmp -exec rm -rf {} + && tar -C /app/storage -xzf - && mkdir -p /app/storage/submissions /app/storage/assignments' < "$SRC/storage.tar.gz"
# Not: API bu klasörleri yalnızca açılışta oluşturur; yedekte boşlarsa yukarıdaki mkdir olmadan yüklemeler 500 verir

echo "Geri yüklendi: $SRC"
