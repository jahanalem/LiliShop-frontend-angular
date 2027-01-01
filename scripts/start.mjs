import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Use Kestrel's existing trusted localhost certificate. Never put its key in the workspace.
const folder = mkdtempSync(join(tmpdir(), 'lilishop-https-'));
const cert = join(folder, 'localhost.pem');
// Let the child CLI handle Ctrl+C so the finally block also runs on a normal stop.
process.on('SIGINT', () => {});
try {
  execFileSync('dotnet', ['dev-certs', 'https', '--check', '--trust']);
  execFileSync('dotnet', ['dev-certs', 'https', '--export-path', cert, '--format', 'PEM', '--no-password']);
  const server = spawnSync(process.execPath, [
    '--use-system-ca', 'node_modules/@angular/cli/bin/ng.js', 'serve',
    '--ssl-cert', cert, '--ssl-key', join(folder, 'localhost.key'), ...process.argv.slice(2),
  ], {
    stdio: 'inherit',
    env: { ...process.env, LILISHOP_DEV_CERT: cert },
  });
  if (server.error) throw server.error;
  process.exitCode = server.status ?? 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
