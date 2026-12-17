import { build as esbuild } from 'esbuild';
import { build as viteBuild } from 'vite';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dev = process.argv.includes('--dev');
const dist = process.argv.includes('--dist');

// Cache every download inside the project (.cache/) so repeat builds never
// re-download Electron / NSIS / 7zip / code-sign helpers. Existing system
// caches can be copied in once (see .cache/README in the build output).
const cacheRoot = path.join(root, '.cache');
process.env.ELECTRON_CACHE = process.env.ELECTRON_CACHE || path.join(cacheRoot, 'electron');
process.env.ELECTRON_BUILDER_CACHE =
  process.env.ELECTRON_BUILDER_CACHE || path.join(cacheRoot, 'electron-builder');
process.env.ELECTRON_CONFIG_CACHE = process.env.ELECTRON_CONFIG_CACHE || process.env.ELECTRON_CACHE;

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: root,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      ...opts,
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
    child.on('error', reject);
  });
}

async function main() {
  console.log('[build] Bundling local server...');
  ensureDir(path.join(root, 'dist-server'));
  await esbuild({
    entryPoints: [path.join(root, 'server/index.ts')],
    outfile: path.join(root, 'dist-server/index.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron', 'node:sqlite'],
    sourcemap: false,
    logLevel: 'info',
  });

  console.log('[build] Bundling Electron main + preload...');
  ensureDir(path.join(root, 'dist-electron'));
  await esbuild({
    entryPoints: [path.join(root, 'electron/main.ts')],
    outfile: path.join(root, 'dist-electron/main.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron'],
    sourcemap: false,
    logLevel: 'info',
  });
  await esbuild({
    entryPoints: [path.join(root, 'electron/preload.ts')],
    outfile: path.join(root, 'dist-electron/preload.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron'],
    sourcemap: false,
    logLevel: 'info',
  });

  if (!dev) {
    console.log('[build] Building renderer...');
    await viteBuild({ configFile: path.join(root, 'vite.config.ts') });
  }

  if (dist) {
    console.log('[build] Packaging with electron-builder...');
    await run(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron-builder', '--win', 'nsis']);
  }

  console.log('[build] Done.');
}

main().catch((err) => {
  console.error('[build] FAILED:', err);
  process.exit(1);
});
