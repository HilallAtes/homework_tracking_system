# Build context depo kökü: docker compose build web
# 1. aşama: web/ (Vite) derlenir. web/package.json henüz yoksa (#2) yer tutucu sayfa kullanılır.
FROM node:20-alpine AS build
WORKDIR /web
COPY web/ ./
COPY nginx/placeholder/ /placeholder/
RUN if [ -f package.json ]; then \
      npm ci && npm run build; \
    else \
      echo "web/package.json yok, yer tutucu sayfa kullanılıyor" && mkdir -p dist && cp -r /placeholder/. dist/; \
    fi

# 2. aşama: yalnızca derlenmiş dosyalar + Nginx ayarları
FROM nginx:1.27-alpine
RUN rm /etc/nginx/conf.d/default.conf
COPY nginx/snippets/ /etc/nginx/snippets/
COPY nginx/default.conf /etc/nginx/conf.d/app.conf
COPY --from=build /web/dist/ /usr/share/nginx/html/
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=6 CMD wget -qO- http://127.0.0.1/health >/dev/null || exit 1
