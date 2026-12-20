import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

function ogImagePlugin() {
  const siteUrl = (process.env.VITE_SITE_URL || '').replace(/\/+$/, '');
  const ogImageUrl = siteUrl ? `${siteUrl}/og-card.png` : './og-card.png';
  return {
    name: 'screencraft-og-image',
    transformIndexHtml(html: string) {
      return html.replaceAll('%OG_IMAGE_URL%', ogImageUrl);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), ogImagePlugin()],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
