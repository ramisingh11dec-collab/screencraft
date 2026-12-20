import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MACHO_MAGICS = new Set([
  0xfeedface, // MH_MAGIC
  0xcefaedfe, // MH_CIGAM
  0xfeedfacf, // MH_MAGIC_64
  0xcffaedfe, // MH_CIGAM_64
  0xcafebabe, // FAT_MAGIC
  0xbebafeca, // FAT_CIGAM
  0xcafebabf, // FAT_MAGIC_64
  0xbfbafeca, // FAT_CIGAM_64
]);

function isMachOBinary(filePath) {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.size < 4) return false;
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(4);
      fs.readSync(fd, buf, 0, 4, 0);
      return MACHO_MAGICS.has(buf.readUInt32BE(0));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function hasUsableCodeSigningIdentity() {
  if (process.env.CSC_LINK) return true;
  try {
    const out = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return /Developer ID Application:|Apple Development:|Mac Developer:/.test(out);
  } catch {
    return false;
  }
}

function walkDepthFirst(dir, results = { binaries: [], frameworks: [], apps: [] }) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '_CodeSignature') continue;
      walkDepthFirst(full, results);
      if (entry.name.endsWith('.framework')) {
        results.frameworks.push(full);
      } else if (entry.name.endsWith('.app')) {
        results.apps.push(full);
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ext === '.dylib' || ext === '.so' || ext === '.node') {
        if (isMachOBinary(full)) {
          results.binaries.push(full);
        }
      } else if (
        // Sign standalone Mach-O helpers inside frameworks (e.g. chrome_crashpad_handler, ShipIt)
        (dir.endsWith(`${path.sep}Helpers`) || dir.endsWith(`${path.sep}Resources`)) &&
        isMachOBinary(full)
      ) {
        results.binaries.push(full);
      }
    }
  }
  return results;
}

function runCodesign(args) {
  execFileSync('codesign', args, { stdio: 'inherit' });
}

/**
 * electron-builder afterPack hook.
 * On Intel macOS builds without an Apple Developer ID certificate, electron-builder skips
 * signing altogether, leaving the bundle completely unsigned (-67062 errSecCSUnsigned).
 * Unsigned bundles force macOS TCC into path-scoped AdhocSignatureCache entries and show
 * `<ID of InvalidCode>` in tccd, breaking Screen Recording & Accessibility across copies.
 *
 * We stage signing in os.tmpdir() (outside iCloud Drive / Desktop FileProvider folders) so
 * FinderInfo / com.apple.fileprovider.fpfs#P extended attributes never break codesign.
 */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;

  if (hasUsableCodeSigningIdentity()) {
    console.log('[afterPack] Apple signing identity detected; deferring to electron-builder.');
    return;
  }

  const appName = context.packager.appInfo.productFilename;
  const appId = context.packager.appInfo.id || 'com.screencraft.desktop';
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  const entitlementsPath = path.resolve(context.packager.projectDir, 'build/entitlements.mac.plist');

  if (!fs.existsSync(appPath)) {
    throw new Error(`afterPack: app bundle not found at ${appPath}`);
  }

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screencraft-sign-'));
  const stagedAppPath = path.join(stageDir, `${appName}.app`);

  try {
    console.log(`[afterPack] Staging ${appPath} in ${stageDir} for clean bottom-up ad-hoc signing...`);
    // Copy without resource forks / FinderInfo / iCloud FileProvider xattrs
    execFileSync('ditto', ['--norsrc', appPath, stagedAppPath], { stdio: 'inherit' });
    execFileSync('xattr', ['-cr', stagedAppPath], { stdio: 'inherit' });

    const contentsDir = path.join(stagedAppPath, 'Contents');
    const { binaries, frameworks, apps } = walkDepthFirst(contentsDir);

    // 1. Sign innermost standalone Mach-O libraries & native addons (.dylib, .so, .node, helpers)
    for (const bin of binaries) {
      runCodesign(['--force', '--sign', '-', bin]);
    }

    // 2. Sign nested frameworks (deepest first; walkDepthFirst visits children before parents)
    for (const fw of frameworks) {
      runCodesign(['--force', '--sign', '-', fw]);
    }

    // 3. Sign nested helper .app bundles with entitlements
    const hasEntitlements = fs.existsSync(entitlementsPath);
    for (const nestedApp of apps) {
      const args = ['--force', '--sign', '-'];
      if (hasEntitlements) args.push('--entitlements', entitlementsPath);
      args.push(nestedApp);
      runCodesign(args);
    }

    // 4. Sign main .app bundle with explicit bundle identifier and entitlements
    const mainArgs = ['--force', '--sign', '-', '--identifier', appId];
    if (hasEntitlements) mainArgs.push('--entitlements', entitlementsPath);
    mainArgs.push(stagedAppPath);
    runCodesign(mainArgs);

    // 5. Strictly verify the entire signed bundle before copying back
    runCodesign(['--verify', '--deep', '--strict', '--verbose=2', stagedAppPath]);

    // 6. Replace output bundle with the verified signed copy
    fs.rmSync(appPath, { recursive: true, force: true });
    execFileSync('ditto', ['--norsrc', stagedAppPath, appPath], { stdio: 'inherit' });
    console.log(`[afterPack] Installed verified ad-hoc signed bundle at ${appPath}`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}
