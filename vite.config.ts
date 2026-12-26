import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

const ORT_FILES = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];

function ogImagePlugin(): Plugin {
  const siteUrl = (process.env.VITE_SITE_URL || '').replace(/\/+$/, '');
  const ogImageUrl = siteUrl ? `${siteUrl}/og-card.png` : './og-card.png';
  return {
    name: 'screencraft-og-image',
    transformIndexHtml(html: string) {
      return html.replaceAll('%OG_IMAGE_URL%', ogImageUrl);
    },
  };
}

/**
 * Self-hosts ONNX Runtime WASM + MJS runtime locally in `/ort/` during dev & production builds
 * so on-device Whisper never loads remote JS/WASM from a CDN (100% Chrome MV3 CSP compliant!).
 */
function selfHostedOrtPlugin(): Plugin {
  const ortSrcDir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
  return {
    name: 'screencraft-self-hosted-ort',
    configureServer(server) {
      server.middlewares.use('/ort', (req, res, next) => {
        const cleanName = path.basename((req.url || '').split('?')[0]);
        if (!ORT_FILES.includes(cleanName)) return next();
        const filePath = path.join(ortSrcDir, cleanName);
        if (!fs.existsSync(filePath)) return next();
        res.setHeader(
          'Content-Type',
          cleanName.endsWith('.wasm') ? 'application/wasm' : 'application/javascript',
        );
        fs.createReadStream(filePath).pipe(res);
      });
    },
    closeBundle() {
      const outOrtDir = path.resolve(__dirname, 'dist/ort');
      fs.mkdirSync(outOrtDir, { recursive: true });
      for (const file of ORT_FILES) {
        const from = path.join(ortSrcDir, file);
        const to = path.join(outOrtDir, file);
        if (fs.existsSync(from)) {
          fs.copyFileSync(from, to);
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), ogImagePlugin(), selfHostedOrtPlugin()],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  worker: {
    format: 'es',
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
