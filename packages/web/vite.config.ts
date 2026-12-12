import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const api = process.env.UPRAVA_API_URL ?? 'http://127.0.0.1:3100';
export default defineConfig({
  plugins: [react()],
  server: { port: Number(process.env.WEB_PORT ?? 5173), host: '127.0.0.1', proxy: { '/api': api, '/health': api, '/ready': api } },
  preview: { port: Number(process.env.WEB_PORT ?? 4173), host: '127.0.0.1', proxy: { '/api': api, '/health': api, '/ready': api } },
  build: { chunkSizeWarningLimit: 2500 },
});
