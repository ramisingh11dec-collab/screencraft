import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const archiver = require('archiver');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const extSrcDir = path.join(projectRoot, 'extension');
const extOutDir = path.join(projectRoot, 'dist-extension');
const releaseDir = path.join(projectRoot, 'release');

const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const version = pkg.version || '0.1.0';

function copyDirRecursive(src, dst, skipNames = new Set()) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(entry.name)) continue;
    // Skip unused asyncify WASM emitted by Vite — whisperWorker explicitly uses self-hosted ort/ort-wasm-simd-threaded.wasm
    if (/^ort-wasm-simd-threaded\.asyncify.*\.wasm$/i.test(entry.name)) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(from, to, skipNames);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

async function zipDirectory(sourceDir, outZipPath) {
  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outZipPath);
    const archive = archiver('zip', { zlib: { level: 9 } });
    output.on('close', () => resolve());
    archive.on('error', reject);
    archive.pipe(output);
    archive.directory(sourceDir, false);
    archive.finalize();
  });
}

async function main() {
  // 1. Ensure fresh Vite production web Studio build exists
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    const viteCli = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
    execFileSync(process.execPath, [viteCli, 'build'], { cwd: projectRoot, stdio: 'inherit' });
  }

  // 2. Clean and populate dist-extension/ with the Studio web app (excluding website-only OG/privacy assets)
  fs.rmSync(extOutDir, { recursive: true, force: true });
  copyDirRecursive(distDir, extOutDir, new Set(['og-card.png', 'privacy.html']));

  // 3. Bundle MV3 service worker, offscreen recorder, in-page studio overlay, legacy telemetry & popup
  await Promise.all([
    build({
      entryPoints: [path.join(extSrcDir, 'background.ts')],
      bundle: true,
      format: 'esm',
      target: 'chrome120',
      minify: true,
      outfile: path.join(extOutDir, 'background.js'),
    }),
    build({
      entryPoints: [path.join(extSrcDir, 'offscreen.ts')],
      bundle: true,
      format: 'iife',
      target: 'chrome120',
      minify: true,
      outfile: path.join(extOutDir, 'offscreen.js'),
    }),
    build({
      entryPoints: [path.join(extSrcDir, 'content-studio-overlay.ts')],
      bundle: true,
      format: 'iife',
      target: 'chrome120',
      minify: true,
      outfile: path.join(extOutDir, 'content-studio-overlay.js'),
    }),
    build({
      entryPoints: [path.join(extSrcDir, 'content-telemetry.ts')],
      bundle: true,
      format: 'iife',
      target: 'chrome120',
      minify: true,
      outfile: path.join(extOutDir, 'content-telemetry.js'),
    }),
    build({
      entryPoints: [path.join(extSrcDir, 'content-voice-dictate.ts')],
      bundle: true,
      format: 'iife',
      target: 'chrome120',
      minify: true,
      outfile: path.join(extOutDir, 'content-voice-dictate.js'),
    }),
    build({
      entryPoints: [path.join(extSrcDir, 'popup.ts')],
      bundle: true,
      format: 'iife',
      target: 'chrome120',
      minify: true,
      outfile: path.join(extOutDir, 'popup.js'),
    }),
    build({
      entryPoints: [path.join(extSrcDir, 'permissions.ts')],
      bundle: true,
      format: 'iife',
      target: 'chrome120',
      minify: true,
      outfile: path.join(extOutDir, 'permissions.js'),
    }),
  ]);

  // 4. Copy manifest.json (synced to package.json version), popup.html, and icons
  const manifest = JSON.parse(fs.readFileSync(path.join(extSrcDir, 'manifest.json'), 'utf8'));
  manifest.version = version;

  // Enforce Chrome Web Store & Microsoft Edge Add-ons strict manifest schema limits
  if (manifest.name.length > 75) {
    throw new Error(`manifest.name exceeds 75 chars (${manifest.name.length})`);
  }
  if (manifest.short_name && manifest.short_name.length > 12) {
    throw new Error(`manifest.short_name exceeds 12 chars (${manifest.short_name.length})`);
  }
  if (manifest.description.length > 132) {
    throw new Error(`manifest.description exceeds 132 chars (${manifest.description.length})`);
  }
  fs.writeFileSync(
    path.join(extOutDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  fs.copyFileSync(path.join(extSrcDir, 'popup.html'), path.join(extOutDir, 'popup.html'));
  fs.copyFileSync(path.join(extSrcDir, 'offscreen.html'), path.join(extOutDir, 'offscreen.html'));
  fs.copyFileSync(path.join(extSrcDir, 'permissions.html'), path.join(extOutDir, 'permissions.html'));
  copyDirRecursive(path.join(extSrcDir, 'icons'), path.join(extOutDir, 'icons'));

  // 5. Strict MV3 integrity & CSP sanity checks before zipping
  const requiredFiles = [
    'manifest.json',
    'index.html',
    'popup.html',
    'popup.js',
    'permissions.html',
    'permissions.js',
    'offscreen.html',
    'offscreen.js',
    'background.js',
    'content-studio-overlay.js',
    'content-telemetry.js',
    'content-voice-dictate.js',
    'ort/ort-wasm-simd-threaded.mjs',
    'ort/ort-wasm-simd-threaded.wasm',
    'icons/icon-16.png',
    'icons/icon-48.png',
    'icons/icon-128.png',
  ];
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(extOutDir, rel))) {
      throw new Error(`Extension build missing required file: ${rel}`);
    }
  }
  const indexHtml = fs.readFileSync(path.join(extOutDir, 'index.html'), 'utf8');
  if (/<script[^>]+src=["']https?:\/\//i.test(indexHtml)) {
    throw new Error('MV3 CSP violation: remote script tag found in index.html');
  }

  // 6. Package Chrome Web Store / Microsoft Edge Add-ons upload ZIP
  const zipName = `ScreenCraft-Chrome-Edge-Extension-v${version}.zip`;
  const zipPath = path.join(releaseDir, zipName);
  await zipDirectory(extOutDir, zipPath);

  const stat = fs.statSync(zipPath);
  console.log(
    `Built Chrome/Edge MV3 extension -> dist-extension/ & release/${zipName} (${(stat.size / 1024).toFixed(0)} KB)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
