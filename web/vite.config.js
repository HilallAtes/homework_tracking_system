import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.js',
    css: false,
  },
  server: {
    port: 5173,
    proxy: {
      // Geliştirmede /api istekleri yerel API'ye (npm run dev, port 3000) yönlenir.
      '/api': { target: process.env.VITE_PROXY_TARGET || 'http://localhost:3000', changeOrigin: true },
    },
  },
});
