import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the built bundle works from any path: a Cloudflare Pages root, a
// Vercel deployment, or a subdirectory of the Databridge.id member area. An
// absolute base would 404 every asset in the last case.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', assetsDir: 'assets', sourcemap: false, target: 'es2020' },
  server: { port: 4173, host: '127.0.0.1' },
  preview: { port: 4173, host: '127.0.0.1' }
});
