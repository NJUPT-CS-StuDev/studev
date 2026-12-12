import { spawnSync } from 'node:child_process';
const stage = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [
  'scripts/world/prepare-next.py',
], { stdio: 'inherit' });
if (stage.error) throw stage.error;
if (stage.status !== 0) process.exit(stage.status || 1);
