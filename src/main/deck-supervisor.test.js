import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

const supervisor = join(process.cwd(), 'scripts', 'deck-supervisor.sh');
let dir = null;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function runSupervisor(command) {
  dir = mkdtempSync(join(tmpdir(), 'deck-supervisor-'));
  const log = join(dir, 'supervisor.log');
  const state = join(dir, 'state');
  const result = spawnSync(supervisor, command, {
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      DECK_SUPERVISOR_LOG: log,
      DECK_TEST_STATE: state,
      DECK_RESTART_DELAY_SECONDS: '0',
      DECK_RESTART_MAX_DELAY_SECONDS: '0',
      DECK_RESTART_STABLE_SECONDS: '60',
    },
  });
  return {
    result,
    log: readFileSync(log, 'utf8'),
    state: readFileSync(state, 'utf8'),
  };
}

describe('Helmdeck supervisor', () => {
  it('does not restart after a normal exit', () => {
    const run = runSupervisor([
      '/bin/bash',
      '-c',
      'printf 1 > "$DECK_TEST_STATE"',
    ]);

    expect(run.result.status).toBe(0);
    expect(run.state).toBe('1');
    expect(run.log).toContain('exited normally; automatic restart disabled for this exit');
  });

  it('restarts after crashes until the child exits normally', () => {
    const run = runSupervisor([
      '/bin/bash',
      '-c',
      'count=0; if [ -f "$DECK_TEST_STATE" ]; then count="$(cat "$DECK_TEST_STATE")"; fi; count=$((count + 1)); printf "%s" "$count" > "$DECK_TEST_STATE"; if [ "$count" -lt 3 ]; then exit 7; fi',
    ]);

    expect(run.result.status).toBe(0);
    expect(run.state).toBe('3');
    expect(run.log.match(/crashed status=7/g)).toHaveLength(2);
    expect(run.log).toContain('exited normally; automatic restart disabled for this exit');
  });

  it('restarts after the SIGTRAP used by the Electron crash report', () => {
    const run = runSupervisor([
      '/bin/bash',
      '-c',
      'count=0; if [ -f "$DECK_TEST_STATE" ]; then count="$(cat "$DECK_TEST_STATE")"; fi; count=$((count + 1)); printf "%s" "$count" > "$DECK_TEST_STATE"; if [ "$count" -lt 2 ]; then kill -TRAP "$$"; fi',
    ]);

    expect(run.result.status).toBe(0);
    expect(run.state).toBe('2');
    expect(run.log).toContain('crashed status=133');
    expect(run.log).toContain('exited normally; automatic restart disabled for this exit');
  });
});
