/**
 * Runs a script with Electron's bundled Node runtime (ELECTRON_RUN_AS_NODE).
 * This keeps `node:sqlite` and Electron ABI behaviour identical to production.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2];
if (!target) {
  console.error('Usage: node scripts/run-electron-node.mjs <script>');
  process.exit(1);
}

const electronModule = await import('electron');
const electronPath = electronModule.default;
const child = spawn(electronPath, [path.resolve(root, target)], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
child.on('exit', (code) => process.exit(code ?? 0));
