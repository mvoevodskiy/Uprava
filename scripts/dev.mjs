// pnpm dev: API (PGlite in memory + dev seed) on :3100 and the web cabinet on :5173 (Vite proxies /api).
import { spawn } from 'node:child_process';
const procs = [
  spawn('pnpm', ['--filter', '@uprava/api', 'dev'], { stdio: 'inherit', env: { ...process.env, UPRAVA_DEV_SEED: process.env.UPRAVA_DEV_SEED ?? '1', PORT: process.env.PORT ?? '3100' } }),
  spawn('pnpm', ['--filter', '@uprava/web', 'dev'], { stdio: 'inherit', env: { ...process.env, UPRAVA_API_URL: `http://127.0.0.1:${process.env.PORT ?? '3100'}` } }),
];
const stop = () => { for (const p of procs) p.kill('SIGTERM'); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => { if (code) { console.error(`process exited with ${code}`); stop(); } });
