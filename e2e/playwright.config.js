// Uçtan uca testler çalışan yığına karşı koşar (Nginx üzerinden, gerçek veritabanı ve seed ile):
//   docker compose up -d --build --wait
//   cd e2e && npm ci && npm test
// Başka bir adrese karşı: E2E_BASE_URL=https://odev.ornek.edu.tr npm test
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  // Senaryolar aynı seed verisini paylaşır; sırayla çalışsınlar
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    // localhost yerine 127.0.0.1: bazı makinelerde Node'un localhost çözümlemesi 10 sn takılıyor
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:8080',
    extraHTTPHeaders: { Accept: 'application/json' },
    trace: 'retain-on-failure',
  },
  projects: [
    // Tarayıcısız: API ve Nginx davranışı (playwright install gerekmez)
    { name: 'api', testMatch: /.*\.api\.spec\.js/ },
    // Arayüz senaryoları (derlenmiş web/, Nginx üzerinden); npx playwright install chromium gerekir.
    // Sayfa istekleri HTML beklediği için api projesinin Accept: application/json başlığı burada yok.
    { name: 'ui', testMatch: /.*\.ui\.spec\.js/, use: { browserName: 'chromium', extraHTTPHeaders: {} } },
  ],
});
