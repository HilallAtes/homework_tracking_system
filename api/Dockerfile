# Build context depo kökü: docker compose build api
FROM node:20-alpine
WORKDIR /app/api
COPY api/package*.json ./
# npm ağ hatasında bazen bozuk node_modules bırakıp 0 ile çıkıyor; npm ls ağacı doğrular, bozuksa build düşer
RUN npm ci --omit=dev && npm ls --omit=dev > /dev/null
COPY api/ ./
COPY db/ /app/db/
EXPOSE 3000
CMD ["sh", "-c", "npm run migrate && npm run seed && node src/index.js"]
