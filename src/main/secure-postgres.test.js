import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { buildPsqlArgs, openPortForward, parseCsv, postgresMissingFields, runPostgresQuery } from './secure-postgres.js';

const PASSWORD = 'p@ss,w0rd"SECRET';
const USER_FROM_SECRET = 'svc-user-xyz';
const b64 = (text) => Buffer.from(text).toString('base64');

function makeSpawn({ port = 41233, emit = true, exitCode = null, stderr = '' } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  const spawnImpl = vi.fn(() => {
    setImmediate(() => {
      if (stderr) child.stderr.emit('data', Buffer.from(stderr));
      if (emit) child.stdout.emit('data', Buffer.from(`Forwarding from 127.0.0.1:${port} -> 5432\n`));
      if (exitCode !== null) child.emit('exit', exitCode);
    });
    return child;
  });
  spawnImpl.child = child;
  return spawnImpl;
}

const staging = {
  kubeContext: 'acme-staging',
  namespace: 'backend',
  postgres: {
    service: 'db-pooler', port: 5432, database: 'acme', user: 'service', secret: 'db-credentials',
    userKey: null, passwordKey: 'db-credentials-password',
  },
};
const dev = { ...staging, kubeContext: 'acme-development', postgres: { ...staging.postgres, user: null, userKey: 'db-credentials-user' } };

// Fake runner: kubectl returns secrets, psql wraps `csv` in the markers it was given.
function makeRunner({ csv = 'n\n1\n', psqlError = null } = {}) {
  const calls = [];
  const runCommand = vi.fn(async (file, args, options) => {
    calls.push({ file, args, options });
    if (file === 'kubectl') {
      const path = args.at(-1);
      return { stdout: b64(path.includes('user') ? USER_FROM_SECRET : PASSWORD) };
    }
    if (psqlError) throw psqlError;
    const nonce = /DECK_BEGIN_(\w+)/.exec(args.join(' '))[1];
    return { stdout: `DECK_BEGIN_${nonce}\n${csv}DECK_END_${nonce}\n` };
  });
  runCommand.calls = calls;
  return runCommand;
}

describe('parseCsv', () => {
  it('parses plain rows and a trailing newline', () => {
    expect(parseCsv('a,b\n1,2\n3,4\n')).toEqual([['a', 'b'], ['1', '2'], ['3', '4']]);
  });

  it('handles quoted commas, doubled quotes and embedded newlines', () => {
    expect(parseCsv('a,b\n"x,y","he said ""hi"""\n"line1\nline2",z\n')).toEqual([
      ['a', 'b'], ['x,y', 'he said "hi"'], ['line1\nline2', 'z'],
    ]);
  });

  it('handles CRLF line breaks, including inside quotes', () => {
    expect(parseCsv('a,b\r\n"x\r\ny",2\r\n')).toEqual([['a', 'b'], ['x\r\ny', '2']]);
  });

  it('keeps empty fields and maps the null marker to null', () => {
    expect(parseCsv('a,b,c\n,"",NULL_m\n', { nullValue: 'NULL_m' })).toEqual([['a', 'b', 'c'], ['', '', null]]);
  });

  it('parses a single empty-string column row and header-only output', () => {
    expect(parseCsv('a\n\nx\n')).toEqual([['a'], [''], ['x']]);
    expect(parseCsv('a,b\n')).toEqual([['a', 'b']]);
    expect(parseCsv('')).toEqual([]);
  });

  it('parses the last row without a trailing newline and rejects unterminated quotes', () => {
    expect(parseCsv('a\n1')).toEqual([['a'], ['1']]);
    expect(() => parseCsv('a\n"open')).toThrow(/unterminated/);
  });
});

describe('postgres runner', () => {
  it('reads the secret, forwards a port and runs psql in a read-only transaction', async () => {
    const runCommand = makeRunner({ csv: 'id,name\n1,"A, B"\n2,\n' });
    const spawnImpl = makeSpawn();
    const result = await runPostgresQuery({ target: dev, sql: 'SELECT 1' }, { runCommand, spawnImpl });
    expect(result).toEqual({ columns: ['id', 'name'], rows: [['1', 'A, B'], ['2', '']] });

    const [userRead, passRead, psql] = runCommand.calls;
    expect(userRead.args).toEqual([
      '--context', 'acme-development', '--namespace', 'backend', 'get', 'secret', 'db-credentials',
      '-o', 'jsonpath={.data.db-credentials-user}',
    ]);
    expect(passRead.args.at(-1)).toBe('jsonpath={.data.db-credentials-password}');
    expect(spawnImpl).toHaveBeenCalledWith('kubectl', [
      '--context', 'acme-development', '--namespace', 'backend', 'port-forward', '--address', '127.0.0.1',
      'svc/db-pooler', ':5432',
    ], expect.any(Object));

    expect(psql.file).toBe('psql');
    const args = psql.args;
    expect(args.slice(0, 5)).toEqual(['-X', '-q', '-v', 'ON_ERROR_STOP=1', '--csv']);
    expect(args).toEqual(expect.arrayContaining(['-h', '127.0.0.1', '-p', '41233', '-U', USER_FROM_SECRET, '-d', 'acme']));
    const commands = args.flatMap((arg, i) => (args[i - 1] === '-c' ? [arg] : []));
    expect(commands[0]).toBe('BEGIN TRANSACTION READ ONLY');
    expect(commands.at(-1)).toBe('ROLLBACK');
    expect(commands[3]).toBe('SELECT 1');
    expect(psql.options.env).toMatchObject({
      PGPASSWORD: PASSWORD,
      PGCONNECT_TIMEOUT: '10',
      PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=30000',
    });
    expect(args.join(' ')).not.toContain(PASSWORD);
    expect(spawnImpl.child.kill).toHaveBeenCalledTimes(1);
  });

  it('runs a write script in one committing transaction and returns the raw output', async () => {
    const runCommand = makeRunner({ csv: 'CREATE TABLE\nINSERT 0 2\n' });
    const result = await runPostgresQuery({ target: staging, sql: 'create table t(a int); insert into t values (1),(2)', write: true }, { runCommand, spawnImpl: makeSpawn() });
    expect(result).toEqual({ output: 'CREATE TABLE\nINSERT 0 2' });
    const psql = runCommand.calls.find((c) => c.file === 'psql');
    expect(psql.args).not.toContain('-q');
    const commands = psql.args.flatMap((arg, i) => (psql.args[i - 1] === '-c' ? [arg] : []));
    expect(commands[0]).toBe('BEGIN');
    expect(commands[1]).toBe('SET LOCAL statement_timeout = 120000');
    expect(commands.at(-1)).toBe('COMMIT');
    expect(psql.options.env.PGOPTIONS).toBe('-c statement_timeout=120000');
    expect(psql.options.env.PGOPTIONS).not.toContain('read_only');
  });

  it('uses the configured static user without reading a user key', async () => {
    const runCommand = makeRunner();
    await runPostgresQuery({ target: staging, sql: 'SELECT 1' }, { runCommand, spawnImpl: makeSpawn() });
    expect(runCommand.calls.filter((c) => c.file === 'kubectl')).toHaveLength(1);
    expect(runCommand.calls[1].args).toEqual(expect.arrayContaining(['-U', 'service']));
  });

  it('kills the port-forward when psql fails and scrubs credentials from the error', async () => {
    const psqlError = Object.assign(new Error('Command failed'), {
      stderr: `psql: FATAL: password authentication failed for user "${USER_FROM_SECRET}" with ${PASSWORD} (${b64(PASSWORD)})`,
    });
    const spawnImpl = makeSpawn();
    const err = await runPostgresQuery({ target: dev, sql: 'SELECT 1' }, { runCommand: makeRunner({ psqlError }), spawnImpl })
      .catch((e) => e);
    expect(err.message).toMatch(/while psql: .*password authentication failed/);
    for (const secret of [PASSWORD, USER_FROM_SECRET, b64(PASSWORD)]) expect(err.message).not.toContain(secret);
    expect(spawnImpl.child.kill).toHaveBeenCalledTimes(1);
  });

  it('never leaks the password when the secret read or port-forward fails', async () => {
    const secretFail = vi.fn().mockRejectedValue(Object.assign(new Error('Error from server (NotFound): secrets "db-credentials" not found'), { stderr: '' }));
    const spawnImpl = makeSpawn();
    await expect(runPostgresQuery({ target: staging, sql: 'SELECT 1' }, { runCommand: secretFail, spawnImpl }))
      .rejects.toThrow(/while reading credentials: .*not found/);
    expect(spawnImpl).not.toHaveBeenCalled();

    const runCommand = makeRunner();
    const failing = makeSpawn({ emit: false, exitCode: 1, stderr: `error: unable to forward port ${PASSWORD}` });
    const err = await runPostgresQuery({ target: staging, sql: 'SELECT 1' }, { runCommand, spawnImpl: failing }).catch((e) => e);
    expect(err.message).toMatch(/while port-forward: kubectl port-forward exited \(code 1\)/);
    expect(err.message).not.toContain(PASSWORD);
    expect(runCommand.calls.some((c) => c.file === 'psql')).toBe(false);
  });

  it('fails clearly when the secret key is empty', async () => {
    const runCommand = vi.fn().mockResolvedValue({ stdout: '' });
    await expect(runPostgresQuery({ target: staging, sql: 'SELECT 1' }, { runCommand, spawnImpl: makeSpawn() }))
      .rejects.toThrow(/has no key db-credentials-password/);
  });

  it('rejects psql output without the result markers', async () => {
    const runCommand = vi.fn(async (file) => (file === 'kubectl' ? { stdout: b64(PASSWORD) } : { stdout: 'garbage' }));
    const spawnImpl = makeSpawn();
    await expect(runPostgresQuery({ target: staging, sql: 'SELECT 1' }, { runCommand, spawnImpl })).rejects.toThrow(/no result/);
    expect(spawnImpl.child.kill).toHaveBeenCalled();
  });

  it('ignores anything psql prints outside the markers', async () => {
    const runCommand = vi.fn(async (file, args) => {
      if (file === 'kubectl') return { stdout: b64(PASSWORD) };
      const nonce = /DECK_BEGIN_(\w+)/.exec(args.join(' '))[1];
      return { stdout: `BEGIN\nSET\nDECK_BEGIN_${nonce}\nn\n7\nDECK_END_${nonce}\nROLLBACK\n` };
    });
    const result = await runPostgresQuery({ target: staging, sql: 'SELECT 7' }, { runCommand, spawnImpl: makeSpawn() });
    expect(result).toEqual({ columns: ['n'], rows: [['7']] });
  });
});

describe('port-forward', () => {
  it('times out, kills the process and reports stderr', async () => {
    vi.useFakeTimers();
    try {
      const spawnImpl = makeSpawn({ emit: false, stderr: 'Unable to connect' });
      const promise = openPortForward({ kubeContext: 'c', namespace: 'n', service: 's', port: 5432 }, { spawnImpl, timeoutMs: 15_000 });
      const caught = promise.catch((e) => e);
      await vi.advanceTimersByTimeAsync(15_000);
      const err = await caught;
      expect(err.message).toMatch(/not ready after 15s: Unable to connect/);
      expect(spawnImpl.child.kill).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects unsafe arguments', () => {
    expect(() => openPortForward({ kubeContext: 'c', namespace: 'n', service: '--x', port: 1 }, { spawnImpl: vi.fn() })).toThrow(/Invalid service/);
  });
});

describe('postgres config helpers', () => {
  it('lists missing fields', () => {
    expect(postgresMissingFields(staging.postgres)).toEqual([]);
    expect(postgresMissingFields({ service: 'a' })).toEqual([
      'postgres.port', 'postgres.database', 'postgres.user or postgres.userKey', 'postgres.secret', 'postgres.passwordKey',
    ]);
  });

  it('builds psql arguments with the query in a single -c', () => {
    const args = buildPsqlArgs({ port: 1, user: 'u', database: 'd', sql: 'SELECT 1', nonce: 'abc' });
    expect(args.filter((a) => a === '-c')).toHaveLength(6);
    expect(args).toContain('SELECT 1');
  });
});
