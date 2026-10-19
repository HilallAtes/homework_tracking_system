# Build context depo kökü: docker compose build api
FROM node:20-alpine
WORKDIR /app/api
COPY api/package*.json ./
RUN npm ci --omit=dev
COPY api/ ./
COPY db/ /app/db/
EXPOSE 3000
CMD ["sh", "-c", "npm run migrate && npm run seed && node src/index.js"]
