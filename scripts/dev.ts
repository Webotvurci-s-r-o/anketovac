// `npm run dev`: spustí server (node src/server/index.ts, sleduje změny) a Vite dev server s proxy na API.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.PORT || '3000';
const children: ChildProcess[] = [];

function run(name: string, command: string, args: string[], env: NodeJS.ProcessEnv = {}): void {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  child.on('exit', (code, signal) => {
    console.log(`[dev] ${name} skončil (${signal ?? code}) — vypínám i zbytek.`);
    shutdown(code ?? 0);
  });
  children.push(child);
}

let stopping = false;
function shutdown(code: number): void {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 300).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

run('server', process.execPath, ['--watch-path=src/server', '--watch-path=src/shared', 'src/server/index.ts'], { PORT: port, TUNNEL: process.env.TUNNEL || 'off' });
run('vite', process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js')], { PORT: port });

console.log(`[dev] Server: http://localhost:${port}  ·  Vite (UI s hot reloadem): http://localhost:${process.env.VITE_PORT || 5173}`);
