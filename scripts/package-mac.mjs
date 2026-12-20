import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const releaseDir = path.join(projectRoot, 'release');
const builderCliJs = path.join(projectRoot, 'node_modules', 'electron-builder', 'cli.js');

const extraArgs = process.argv.slice(2);

if (process.platform !== 'darwin') {
  execFileSync(process.execPath, [builderCliJs, '--config', 'electron-builder.yml', ...extraArgs], {
    cwd: projectRoot,
    stdio: 'inherit',
  });
  process.exit(0);
}

// Stage macOS packaging outside iCloud Drive / ~/Desktop so FileProvider never injects
// com.apple.FinderInfo detritus into the .app bundle before hdiutil creates the .dmg,
// and avoid leaving an unpacked release/mac/ScreenCraft.app that competes with
// /Applications/ScreenCraft.app in macOS LaunchServices & System Settings TCC.
const stageOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screencraft-release-'));

try {
  const args = [
    '--config',
    'electron-builder.yml',
    ...(extraArgs.length > 0 ? extraArgs : ['--mac', 'dmg', 'zip']),
    `-c.directories.output=${stageOutDir}`,
  ];
  console.log(`[package] Building macOS artifacts in clean staging dir: ${stageOutDir}`);
  execFileSync(process.execPath, [builderCliJs, ...args], { cwd: projectRoot, stdio: 'inherit' });

  fs.mkdirSync(releaseDir, { recursive: true });

  // Remove any stale unpacked mac/*.app inside ~/Desktop/release so LaunchServices & TCC
  // resolve com.screencraft.desktop exclusively to /Applications/ScreenCraft.app.
  for (const staleDir of ['mac', 'mac-arm64', 'mac-universal']) {
    const p = path.join(releaseDir, staleDir);
    if (fs.existsSync(p)) {
      fs.rmSync(p, { recursive: true, force: true });
    }
  }

  for (const entry of fs.readdirSync(stageOutDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const src = path.join(stageOutDir, entry.name);
    const dst = path.join(releaseDir, entry.name);
    fs.copyFileSync(src, dst);
    console.log(`[package] Copied release/${entry.name}`);
  }
} finally {
  fs.rmSync(stageOutDir, { recursive: true, force: true });
}
