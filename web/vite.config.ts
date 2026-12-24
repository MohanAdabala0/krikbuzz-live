import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = 'http://localhost:8080';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  // While developing, the page and the API look like one site, just as they do when live.
  server: { proxy: { '/api': server, '/ws': { target: server, ws: true } } },
});
