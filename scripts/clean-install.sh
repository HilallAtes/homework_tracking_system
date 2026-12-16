#!/bin/sh
# Boş makinede kurulum provası (#34, docs/is-bolumu.pdf §3.5 senaryo 10).
# Depoyu geçici bir klasöre sıfırdan klonlar, README'deki adımlarla kaldırır,
# smoke-test ve uçtan uca testleri koşar, sonra her şeyi siler.
#   scripts/clean-install.sh                 → main dalı
#   scripts/clean-install.sh ops/bir-dal     → başka bir dal
#   KEEP=1 scripts/clean-install.sh          → bitince yığını ve klasörü silme
# Gerekenler: git, Docker (compose v2), Node.js 20, curl. 8080 portu boş olmalı.
set -eu

BRANCH=${1:-main}
REPO=${REPO:-https://github.com/HilallAtes/homework_tracking_system.git}
WORK=$(mktemp -d)
PROJECT=odev-prova
cd "$WORK"

cleanup() {
  if [ "${KEEP:-0}" = 1 ]; then
    echo "KEEP=1: yığın çalışıyor, klasör: $WORK/repo (kapatmak için: docker compose -p $PROJECT down -v)"
    return
  fi
  echo "Temizleniyor..."
  (cd "$WORK/repo" 2>/dev/null && docker compose -p "$PROJECT" down -v --remove-orphans >/dev/null 2>&1) || true
  rm -rf "$WORK"
}
trap cleanup EXIT

step() { echo; echo "==> $1"; }
START=$(date +%s)

step "1. git clone ($BRANCH)"
git clone --depth 1 --branch "$BRANCH" "$REPO" repo
cd repo

step "2. cp .env.example .env"
cp .env.example .env

step "3. docker compose up --build --wait"
docker compose -p "$PROJECT" up -d --build --wait

step "4. Hızlı kontrol (scripts/smoke-test.sh)"
sh scripts/smoke-test.sh http://127.0.0.1:8080

step "5. Uçtan uca testler (e2e/)"
cd e2e
npm ci --no-audit --no-fund
if npx playwright install chromium >/dev/null 2>&1; then
  npm test
else
  echo "Chromium kurulamadı, yalnızca tarayıcısız senaryolar koşuluyor"
  npm run test:api
fi

echo
echo "Kurulum provası başarılı ($(( $(date +%s) - START )) sn)"
