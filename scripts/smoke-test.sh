#!/bin/sh
# Çalışan yığına karşı hızlı kontrol: kurulumdan ve yayına almadan sonra (#30, #34).
#   scripts/smoke-test.sh                          → http://127.0.0.1:8080 (yerel docker compose)
#   scripts/smoke-test.sh https://odev.ornek.edu.tr → yayın ortamı (HTTPS kontrolleri de yapılır)
# Şifre SEED_PASSWORD, varsayılan gizli1234. Gerekenler: curl.
# Hata olursa hangi kontrolün düştüğünü yazar ve 1 ile çıkar.
set -u

BASE=${1:-http://127.0.0.1:8080}
BASE=${BASE%/}
PASSWORD=${SEED_PASSWORD:-gizli1234}
FAILED=0
PASSED=0

ok()   { PASSED=$((PASSED + 1)); echo "  ✓ $1"; }
fail() { FAILED=$((FAILED + 1)); echo "  ✗ $1"; }

# check <açıklama> <beklenen HTTP kodu> <curl argümanları...>
check() {
  desc=$1; want=$2; shift 2
  got=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$@")
  if [ "$got" = "$want" ]; then ok "$desc ($got)"; else fail "$desc: $want bekleniyordu, $got geldi"; fi
}

echo "Hedef: $BASE"

echo "Sağlık"
health=$(curl -s --max-time 15 "$BASE/health")
case "$health" in
  *'"status":"ok"'*'"db":"ok"'*) ok "/health veritabanına ulaşıyor" ;;
  *) fail "/health: $health" ;;
esac

echo "Arayüz"
check "/ derlenmiş arayüzü döner" 200 "$BASE/"
check "SPA rotası (/login) index.html'e düşer" 200 "$BASE/login"
if curl -s --max-time 15 "$BASE/" | grep -q '<div id="root">'; then ok "index.html React kökünü içeriyor"; else fail "index.html'de <div id=\"root\"> yok (yer tutucu sayfa mı?)"; fi

echo "Güvenlik"
headers=$(curl -sI --max-time 15 "$BASE/")
for h in 'x-content-type-options: nosniff' 'x-frame-options: deny' 'content-security-policy:'; do
  if printf '%s' "$headers" | grep -qi "^$h"; then ok "başlık: $h"; else fail "başlık eksik: $h"; fi
done
check "/storage doğrudan sunulmuyor" 404 "$BASE/storage/submissions/x"
check "/.env sunulmuyor" 404 "$BASE/.env"
check "/.git sunulmuyor" 404 "$BASE/.git/config"
check "/api token olmadan 401" 401 "$BASE/api/auth/me"

case "$BASE" in
  https://*)
    host=${BASE#https://}; host=${host%%/*}
    check "HTTP → HTTPS yönlendirmesi" 301 "http://$host/"
    if printf '%s' "$headers" | grep -qi '^strict-transport-security:'; then ok "HSTS başlığı var"; else fail "HSTS başlığı yok"; fi
    expiry=$(echo | openssl s_client -servername "$host" -connect "$host:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
    if [ -n "$expiry" ]; then ok "sertifika bitişi: $expiry"; else fail "sertifika okunamadı"; fi
    ;;
esac

echo "Seed hesaplarıyla giriş"
for email in admin@ogr.edu.tr ayse.demir@ogr.edu.tr ali.yilmaz@ogr.edu.tr; do
  check "$email giriş yapar" 200 -X POST -H 'Content-Type: application/json' \
    -d "{\"email\":\"$email\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/login"
done

echo
echo "$PASSED kontrol geçti, $FAILED kontrol düştü"
[ "$FAILED" -eq 0 ]
