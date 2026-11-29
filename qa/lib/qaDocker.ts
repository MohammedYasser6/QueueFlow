// Docker helpers for the QA scripts: restart the api in a given mode, and simulate a crash.
import { execFileSync } from 'node:child_process';
import { getHealth, waitUntilHealthy } from './qaHttp';

export interface ApiMode {
  queueSafety: 'on' | 'off';
  emailMode: 'outbox' | 'inline';
}

export const NORMAL_MODE: ApiMode = { queueSafety: 'on', emailMode: 'outbox' };

// Recreates the api container with the given mode and waits until /health confirms that mode.
export async function startApiInMode(mode: ApiMode): Promise<void> {
  execFileSync('docker', ['compose', 'up', '-d', '--force-recreate', '--no-deps', 'api'], {
    env: { ...process.env, QUEUE_SAFETY: mode.queueSafety, EMAIL_MODE: mode.emailMode },
    stdio: 'pipe',
  });
  if ((await waitUntilHealthy(60_000)) === null) {
    throw new Error('api did not become healthy within 60 s');
  }
  const health = await getHealth();
  const actual = health.body?.mode;
  if (actual?.queueSafety !== mode.queueSafety || actual?.emailMode !== mode.emailMode) {
    throw new Error(`api runs in mode ${JSON.stringify(actual)}, expected ${JSON.stringify(mode)}`);
  }
}

// How many times Docker has restarted the api container (proof that a crash really happened).
export function apiRestartCount(): number {
  const containerId = execFileSync('docker', ['compose', 'ps', '-q', 'api'], { stdio: 'pipe' }).toString().trim();
  return Number(execFileSync('docker', ['inspect', '-f', '{{.RestartCount}}', containerId], { stdio: 'pipe' }).toString().trim());
}

// [QA-04] Simulates a real crash: SIGKILL the Node process INSIDE the container. (`docker kill` is
// treated by Docker as a manual stop, so the restart policy would ignore it; see m3-report.)
export function crashApiProcess(): void {
  try {
    execFileSync('docker', ['compose', 'exec', '-T', 'api', 'sh', '-c', 'kill -9 $(pgrep -f "[p]reflight.cjs")'], {
      stdio: 'pipe',
    });
  } catch {
    // docker exec may report an error because the container dies under it; that is expected.
  }
}
