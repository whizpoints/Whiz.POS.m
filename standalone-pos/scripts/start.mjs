import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dev = process.argv.includes('--dev');
const children = [];
let shuttingDown = false;

function findFreePort(start = 5055) {
  return new Promise((resolve, reject) => {
    let port = start;
    const tryPort = () => {
      const server = net.createServer();
      server.unref();
      server.on('error', () => {
        port += 1;
        if (port > start + 50) reject(new Error('No free port found'));
        else tryPort();
      });
      server.listen(port, '127.0.0.1', () => {
        server.close(() => resolve(port));
      });
    };
    tryPort();
  });
}

async function waitFor(url, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok || res.status === 401 || res.status === 404) return true;
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

function run(cmd, args, env = {}) {
  const child = spawn(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env },
    shell: process.platform === 'win32',
  });
  children.push(child);
  return child;
}

async function ensureBuild() {
  const needServer = !fs.existsSync(path.join(root, 'dist-server/index.cjs'));
  const needElectron = !fs.existsSync(path.join(root, 'dist-electron/main.cjs'));
  const needClient = !dev && !fs.existsSync(path.join(root, 'client/dist/index.html'));
  if (needServer || needElectron || needClient || dev) {
    console.log('[start] Preparing application bundles...');
    await new Promise((resolve, reject) => {
      const args = [path.join(root, 'scripts/build.mjs')];
      if (dev) args.push('--dev');
      const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit' });
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('Build failed'))));
      child.on('error', reject);
    });
  }
}

async function main() {
  await ensureBuild();

  const port = await findFreePort(Number(process.env.PORT) || 5055);
  const apiUrl = `http://127.0.0.1:${port}`;
  console.log(`[start] Local API will listen on ${apiUrl}`);

  let vite = null;
  if (dev) {
    console.log('[start] Starting Vite dev server...');
    vite = run(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', '--port', '5173', '--strictPort'], {
      VITE_API_TARGET: apiUrl,
    });
    const ok = await waitFor('http://127.0.0.1:5173/', 30000);
    if (!ok) throw new Error('Vite dev server did not start');
  }

  const electronPath = (await import('electron')).default;
  const env = {
    PORT: String(port),
    WHIZPOS_LOCAL_API: apiUrl,
  };
  if (dev) env.VITE_DEV_SERVER_URL = 'http://127.0.0.1:5173';

  console.log('[start] Launching WhizPoint POS...');
  const electron = run(electronPath, ['.'], env);

  electron.on('exit', (code) => {
    shutdown(code ?? 0);
  });

  function shutdown(code = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) {
      try {
        if (!child.killed) child.kill();
      } catch {}
    }
    process.exit(code);
  }

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  if (vite) {
    vite.on('exit', (code) => {
      if (!shuttingDown && code !== 0) shutdown(code ?? 1);
    });
  }
}

main().catch((err) => {
  console.error('[start] FAILED:', err);
  process.exit(1);
});
