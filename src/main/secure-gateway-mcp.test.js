import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMasker } from './secure-mask.js';
import {
  BLOCK_MESSAGE,
  SECURE_SOURCES_LAST_GOOD_FILE,
  buildKubectlLogsArgs,
  createSecureGateway,
  createSecureToolGuard,
  limitLogLines,
  loadSecureSources,
  protectedHostsOf,
  runSecureLogs,
  runSecureSql,
  runSecureSqlWrite,
  secureSourcesPath,
  sqlBackendFor,
  secureToolDecision,
  validateReadOnlySql,
  validateWriteSql,
  writableEnvs,
  wrapWithLimit,
} from './secure-gateway-mcp.js';

const PROJECT_ID = 'test-project';
const HOSTS = ['metabase.acme.example'];

function fakeSpawn(port = 41233) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  const spawnImpl = vi.fn(() => {
    setImmediate(() => child.stdout.emit('data', Buffer.from(`Forwarding from 127.0.0.1:${port} -> 5432\nForwarding from [::1]:${port} -> 5432\n`)));
    return child;
  });
  spawnImpl.child = child;
  return spawnImpl;
}

describe('secure SQL validator', () => {
  it('accepts SELECT and WITH queries', () => {
    expect(validateReadOnlySql('SELECT id, amount FROM payments WHERE status = \'FAILED\';')).toBe(
      "SELECT id, amount FROM payments WHERE status = 'FAILED'",
    );
    expect(validateReadOnlySql('with x as (select 1 as a) select * from x')).toContain('with x as');
  });

  it('accepts forbidden keywords inside string literals, quoted identifiers and dollar quotes', () => {
    expect(() => validateReadOnlySql("SELECT * FROM logs WHERE msg = 'DELETE FROM users; DROP TABLE x'")).not.toThrow();
    expect(() => validateReadOnlySql('SELECT "update", "set" FROM t')).not.toThrow();
    expect(() => validateReadOnlySql('SELECT $$ insert $$ AS a')).not.toThrow();
    expect(() => validateReadOnlySql("SELECT E'it\\'s; delete' AS a")).not.toThrow();
    expect(() => validateReadOnlySql('SELECT is_deleted, updated_at, settings FROM t')).not.toThrow();
  });

  it('rejects DML, DDL and dangerous functions', () => {
    expect(() => validateReadOnlySql('DELETE FROM payments')).toThrow(/SELECT or WITH/);
    expect(() => validateReadOnlySql('WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d')).toThrow(/DELETE/);
    expect(() => validateReadOnlySql('SELECT * INTO copy_t FROM t')).toThrow(/INTO/);
    expect(() => validateReadOnlySql('SELECT pg_sleep(10)')).toThrow(/PG_SLEEP/);
    expect(() => validateReadOnlySql("SELECT * FROM dblink('x', 'y')")).toThrow(/DBLINK/);
    expect(() => validateReadOnlySql("SELECT lo_import('/etc/passwd')")).toThrow(/LO_IMPORT/);
    expect(() => validateReadOnlySql('SELECT * FROM t FOR UPDATE')).toThrow(/UPDATE/);
  });

  it('rejects multiple statements and comment tricks', () => {
    expect(() => validateReadOnlySql('SELECT 1; DELETE FROM t')).toThrow(/single SQL statement/);
    expect(() => validateReadOnlySql('SELECT 1; --')).not.toThrow();
    expect(() => validateReadOnlySql('SELECT 1; -- \n DROP TABLE t')).toThrow(/single SQL statement/);
    expect(() => validateReadOnlySql('SELECT 1 /* */ ; DELETE FROM t')).toThrow(/single SQL statement/);
    expect(() => validateReadOnlySql('/* */ DELETE FROM t')).toThrow(/SELECT or WITH/);
    expect(() => validateReadOnlySql('SELECT 1 /* unterminated')).toThrow(/Unterminated/);
    expect(() => validateReadOnlySql("SELECT 'open")).toThrow(/Unterminated/);
    expect(() => validateReadOnlySql('SELECT /* /* nested */ */ 1')).not.toThrow();
  });

  it('strips comments so the limit wrapper cannot be commented out', () => {
    const statement = validateReadOnlySql('SELECT 1 -- trailing');
    expect(wrapWithLimit(statement, 500)).toBe('SELECT * FROM (\nSELECT 1\n) AS q LIMIT 201');
    expect(wrapWithLimit(statement)).toContain('LIMIT 51');
  });
});

describe('secure_sql tool', () => {
  const config = { envs: { prod: { metabaseUrl: 'https://metabase.acme.example/', metabaseDatabaseId: 2 } } };

  it('runs a rehydrated, capped query and returns masked rows', async () => {
    const masker = createMasker();
    masker.maskText('GB82 WEST 1234 5698 7654 32');
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      text: async () => JSON.stringify({
        status: 'completed',
        data: {
          cols: [{ name: 'id' }, { name: 'payer_name' }, { name: 'amount' }, { name: 'payload' }],
          rows: [['550e8400-e29b-41d4-a716-446655440000', 'Jane Roe', 10.5, 'secret text'], ['b', 'Jane Roe', 3, null], ['c', 'X', 1, null]],
        },
      }),
    });
    const text = await runSecureSql(
      { env: 'prod', sql: "select * from payments where iban = '<IBAN_1>'", limit: 2 },
      { config, masker, getMetabaseSession: async () => 'session-id', fetchImpl },
    );
    const [url, request] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://metabase.acme.example/api/dataset');
    expect(request.headers['X-Metabase-Session']).toBe('session-id');
    const body = JSON.parse(request.body);
    expect(body.database).toBe(2);
    expect(body.native.query).toBe("SELECT * FROM (\nselect * from payments where iban = 'GB82 WEST 1234 5698 7654 32'\n) AS q LIMIT 3");
    expect(text).toContain('id\tpayer_name\tamount\tpayload');
    expect(text).toContain('550e8400-e29b-41d4-a716-446655440000\t<NAME_1>\t10.5\t<HIDDEN_TEXT len=11>');
    expect(text).toContain('b\t<NAME_1>\t3\tNULL');
    expect(text).not.toContain('Jane');
    expect(text).toContain('rows: 2 (capped at 2)');
  });

  it('reports missing configuration without calling Metabase', async () => {
    const fetchImpl = vi.fn();
    await expect(runSecureSql(
      { env: 'prod', sql: 'select 1' },
      { config: { envs: { prod: { metabaseUrl: 'https://m.example', metabaseDatabaseId: null } } }, masker: createMasker(), fetchImpl },
    )).rejects.toThrow(/not configured: set metabaseDatabaseId/);
    await expect(runSecureSql({ env: 'qa', sql: 'select 1' }, { config, masker: createMasker(), fetchImpl })).rejects.toThrow(/Unknown env/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('secure_sql backend selection', () => {
  const postgres = {
    service: 'db-pooler', port: 5432, database: 'acme', user: 'service', secret: 'db-credentials',
    userKey: null, passwordKey: 'db-credentials-password',
  };
  const both = { metabaseUrl: 'https://m.example', metabaseDatabaseId: 2, kubeContext: 'ctx', namespace: 'backend', postgres };

  it('prefers Metabase when it is fully configured', () => {
    expect(sqlBackendFor('prod', both)).toBe('metabase');
  });

  it('falls back to Postgres without Metabase settings', () => {
    expect(sqlBackendFor('dev', { ...both, metabaseUrl: null, metabaseDatabaseId: null })).toBe('postgres');
    expect(sqlBackendFor('dev', { ...both, metabaseDatabaseId: null })).toBe('postgres');
  });

  it('reports both options when nothing is configured', () => {
    expect(() => sqlBackendFor('x', { metabaseUrl: null, metabaseDatabaseId: null })).toThrow(/Metabase\) or a "postgres" block/);
  });

  it('reports missing Postgres fields', () => {
    expect(() => sqlBackendFor('x', { kubeContext: null, namespace: 'backend', postgres: { service: 'a' } }))
      .toThrow(/postgres\.port.*kubeContext/);
  });

  it('routes secure_sql to Postgres and does not call Metabase', async () => {
    const masker = createMasker();
    const fetchImpl = vi.fn();
    const runCommand = vi.fn(async (file, args) => {
      if (file === 'kubectl') return { stdout: Buffer.from('s3cr3t-pw').toString('base64') };
      const sql = args[args.indexOf('-c', args.indexOf('-c', args.indexOf('-c', args.indexOf('-c') + 1) + 1) + 1) + 1];
      expect(sql).toBe('SELECT * FROM (\nselect id, payer_name from t\n) AS q LIMIT 3');
      const nonce = /DECK_BEGIN_(\w+)/.exec(args.join(' '))[1];
      return { stdout: `DECK_BEGIN_${nonce}\nid,payer_name\n1,Jane Roe\n2,Jane Roe\nDECK_END_${nonce}\n` };
    });
    const spawnImpl = fakeSpawn();
    const text = await runSecureSql(
      { env: 'staging', sql: 'select id, payer_name from t', limit: 2 },
      { config: { envs: { staging: { ...both, metabaseUrl: null, metabaseDatabaseId: null } } }, masker, fetchImpl, runCommand, spawnImpl },
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(text).toBe('id\tpayer_name\n1\t<NAME_1>\n2\t<NAME_1>\n\nrows: 2');
    expect(text).not.toContain('Jane');
    expect(spawnImpl.child.kill).toHaveBeenCalled();
  });

  it('rejects backslashes outside literals (psql meta-commands)', () => {
    expect(() => validateReadOnlySql('select 1 \\gset')).toThrow(/Backslashes/);
    expect(() => validateReadOnlySql("select 'a\\b'")).not.toThrow();
  });
});

describe('secure log limiter', () => {
  it('collapses duplicates and keeps the newest lines', () => {
    const lines = ['a', 'b', 'a', 'c', 'a'];
    const result = limitLogLines(lines, { maxLines: 2 });
    expect(result.lines).toEqual(['c', '[x3] a']);
    expect(result.droppedByLines).toBe(1);
    expect(result.unique).toBe(3);
  });

  it('caps by characters from the newest end and truncates long lines', () => {
    const lines = Array.from({ length: 10 }, (_, i) => `line-${i}-${'x'.repeat(20)}`);
    const result = limitLogLines(lines, { maxChars: 60 });
    expect(result.lines.at(-1)).toContain('line-9');
    expect(result.lines.length).toBe(2);
    expect(result.droppedByChars).toBe(8);
    const long = limitLogLines(['y'.repeat(700)], { maxLineChars: 100 });
    expect(long.lines[0]).toContain('…[+600 chars]');
    expect(long.truncatedLines).toBe(1);
  });
});

describe('secure_logs tool', () => {
  const config = { envs: { dev: { kubeContext: 'acme-development', namespace: 'backend' }, prod: { kubeContext: null } } };

  it('builds safe kubectl arguments', () => {
    expect(buildKubectlLogsArgs({ kubeContext: 'ctx', namespace: 'backend', selector: 'app=payments', since: '2h', tail: 100 })).toEqual([
      '--context', 'ctx', '--namespace', 'backend', 'logs', '-l', 'app=payments', '--prefix=true',
      '--max-log-requests=20', '--all-containers=true', '--since=2h', '--tail=100',
    ]);
    expect(() => buildKubectlLogsArgs({ kubeContext: 'ctx', namespace: 'backend', deployment: '--raw=/x', since: '1h' })).toThrow(/Invalid deployment/);
    expect(() => buildKubectlLogsArgs({ kubeContext: 'ctx', namespace: 'a b', deployment: 'api' })).toThrow(/Invalid namespace/);
    expect(() => buildKubectlLogsArgs({ kubeContext: 'ctx', namespace: 'backend', deployment: 'api', since: '1d' })).toThrow(/since/);
    expect(() => buildKubectlLogsArgs({ kubeContext: 'ctx', namespace: 'backend', since: '1h' })).toThrow(/exactly one/);
  });

  it('filters by a rehydrated grep, masks and dedupes lines', async () => {
    const masker = createMasker();
    masker.maskText('jane@example.com');
    const runCommand = vi.fn().mockResolvedValue({
      stdout: [
        'INFO payment ok for jane@example.com amount 10 EUR',
        'INFO payment ok for jane@example.com amount 10 EUR',
        'INFO unrelated',
        'WARN jane@example.com card 4111 1111 1111 1111',
      ].join('\n'),
    });
    const text = await runSecureLogs(
      { env: 'dev', deployment: 'payments-api', grep: '<EMAIL_1>', since: '30m' },
      { config, masker, runCommand },
    );
    expect(runCommand).toHaveBeenCalledWith('kubectl', expect.arrayContaining(['--context', 'acme-development', 'deployment/payments-api', '--since=30m']), expect.any(Object));
    expect(text).toContain('[x2] INFO payment ok for <EMAIL_1> amount 10 EUR');
    expect(text).toContain('WARN <EMAIL_1> card <CARD_1…1111>');
    expect(text).not.toContain('unrelated');
    expect(text).not.toContain('jane@');
    expect(text).toContain('matched lines: 3');
  });

  it('reports a missing kube context', async () => {
    await expect(runSecureLogs({ env: 'prod', deployment: 'api', grep: 'x' }, { config, masker: createMasker(), runCommand: vi.fn() }))
      .rejects.toThrow(/not configured: set kubeContext/);
  });

  it('masks kubectl error output', async () => {
    const masker = createMasker();
    const runCommand = vi.fn().mockRejectedValue(Object.assign(new Error('fail'), { stderr: 'error for bob@example.com' }));
    const gateway = { config, masker, runCommand };
    await expect(runSecureLogs({ env: 'dev', deployment: 'api', grep: 'x' }, gateway)).rejects.toThrow(/kubectl logs failed/);
    const err = await runSecureLogs({ env: 'dev', deployment: 'api', grep: 'x' }, gateway).catch((e) => e);
    expect(masker.maskText(err.message)).toBe('kubectl logs failed: error for <EMAIL_1>');
  });
});

describe('secure_logs tool on Datadog', () => {
  const config = { envs: { prod: { kubeContext: null, datadogUrl: 'https://app.datadoghq.eu' } } };
  const jsonResponse = (status, body) => ({ ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

  it('queries the Datadog Logs API with a rehydrated query and returns masked lines, oldest first', async () => {
    const masker = createMasker();
    masker.maskText('jane@example.com');
    const datadogFetch = vi.fn().mockResolvedValue(jsonResponse(200, {
      result: {
        events: [
          { event: { timestamp: '2026-11-30T12:46:31Z', service: 'pwe-svc', status: 'info', message: 'reject code for jane@example.com', custom: { code: 'AC04' } } },
          { event: { timestamp: '2026-11-30T12:46:30Z', service: 'pwe-svc', status: 'info', message: 'webhook\nreceived' } },
        ],
      },
    }));
    const runCommand = vi.fn();
    const text = await runSecureLogs(
      { env: 'prod', deployment: 'pwe-svc', grep: '"<EMAIL_1>"', since: '7d', tail: 5000 },
      { config, masker, runCommand, datadogFetch },
    );
    expect(runCommand).not.toHaveBeenCalled();
    const [url, init] = datadogFetch.mock.calls[0];
    expect(url).toBe('https://app.datadoghq.eu/api/v1/logs-analytics/list?type=logs');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body);
    expect(body.list.search.query).toBe('service:pwe-svc "jane@example.com"');
    expect(body.list.limit).toBe(1000);
    const windowMs = body.list.time.to - body.list.time.from;
    expect(Math.round(windowMs / 3600_000)).toBe(7 * 24);
    expect(text.indexOf('webhook received')).toBeLessThan(text.indexOf('reject code for <EMAIL_1> {"code":"AC04"}'));
    expect(text).not.toContain('jane@');
    expect(text).toContain('matched lines: 2');
  });

  it('rejects kubectl-only options and windows over 15 days', async () => {
    const gateway = { config, masker: createMasker(), datadogFetch: vi.fn() };
    await expect(runSecureLogs({ env: 'prod', grep: 'x', regex: true }, gateway)).rejects.toThrow(/Datadog query/);
    await expect(runSecureLogs({ env: 'prod', grep: 'x', selector: 'app=x' }, gateway)).rejects.toThrow(/Datadog query/);
    await expect(runSecureLogs({ env: 'prod', grep: 'x', since: '16d' }, gateway)).rejects.toThrow(/max 15d/);
    await expect(runSecureLogs({ env: 'prod', grep: 'x', deployment: 'a b' }, gateway)).rejects.toThrow(/Invalid deployment/);
    expect(gateway.datadogFetch).not.toHaveBeenCalled();
  });

  it('asks the user to sign in when the Datadog session is missing', async () => {
    const masker = createMasker();
    await expect(runSecureLogs({ env: 'prod', grep: 'x' }, { config, masker, datadogFetch: vi.fn().mockResolvedValue(jsonResponse(403, 'Forbidden')) }))
      .rejects.toThrow(/sign in to https:\/\/app\.datadoghq\.eu/);
    await expect(runSecureLogs({ env: 'prod', grep: 'x' }, { config, masker, datadogFetch: vi.fn().mockResolvedValue(jsonResponse(200, '<html>login</html>')) }))
      .rejects.toThrow(/non-JSON/);
  });

  it('returns a short note when nothing matches', async () => {
    const datadogFetch = vi.fn().mockResolvedValue(jsonResponse(200, { result: { events: [] } }));
    expect(await runSecureLogs({ env: 'prod', grep: 'x' }, { config, masker: createMasker(), datadogFetch })).toBe('No matching log lines.');
  });
});

describe('secure leak-path guard', () => {
  const decide = (tool, input, browserUrl = '') => secureToolDecision(tool, input, { metabaseHosts: HOSTS, browserUrl });

  it('blocks direct database and pod access from shell commands', () => {
    for (const command of [
      'psql "$DATABASE_URL" -c "select 1"',
      'docker exec db pg_dump app > dump.sql',
      'kubectl --context acme-production -n backend logs deploy/api',
      'kubectl exec -it api-0 -- sh',
      'kubectl port-forward svc/db 5432',
      'kubectl cp backend/api-0:/tmp/x ./x',
      'kubectl attach api-0',
      'curl -s https://metabase.acme.example/api/card',
      'wget https://METABASE.acme.example/',
    ]) {
      expect(decide('Bash', { command })?.message, command).toBe(BLOCK_MESSAGE);
    }
  });

  it('allows harmless commands', () => {
    for (const command of [
      'kubectl get pods -n backend',
      'kubectl get pods -l app=logs',
      'kubectl get svc,deploy -n backend',
      'kubectl get pods secrets-api-0 -l app=secrets',
      'kubectl describe pod logs-api-0',
      'kubectl describe pod logs-api-0',
      'npm test',
      'curl https://example.com',
    ]) {
      expect(decide('Bash', { command }), command).toBe(null);
    }
  });

  it('blocks reading Kubernetes secrets from the shell', () => {
    for (const command of [
      'kubectl get secret db-credentials -n backend -o yaml',
      'kubectl --context acme-staging -n backend get secrets',
      "kubectl get secret db-credentials -o jsonpath='{.data.x}' | base64 -d",
      'kubectl get pods,secrets',
      'kubectl get secret/db-credentials -o json',
      'echo $(kubectl get secret x -o json)',
      'kubectl get --raw /api/v1/namespaces/backend/secrets',
      'cd /tmp && kubectl get Secret db',
    ]) {
      expect(decide('Bash', { command })?.message, command).toBe(BLOCK_MESSAGE);
    }
    expect(decide('Bash', { command: 'kubectl get pods -n backend' })).toBe(null);
    expect(decide('Bash', { command: 'kubectl get deploy,svc' })).toBe(null);
  });

  it('blocks the Helmdeck browser on the Metabase host', () => {
    expect(decide('mcp__browser__browser_navigate', { url: 'https://metabase.acme.example/question/1' })).not.toBe(null);
    expect(decide('mcp__browser__browser_navigate', { url: 'metabase.acme.example' })).not.toBe(null);
    expect(decide('mcp__browser__browser_read', {}, 'https://metabase.acme.example/dashboard/2')).not.toBe(null);
    expect(decide('mcp__browser__browser_screenshot', {}, 'https://metabase.acme.example/')).not.toBe(null);
    expect(decide('mcp__browser__browser_navigate', { url: 'https://example.com' }, 'https://metabase.acme.example/')).not.toBe(null);
    expect(decide('mcp__browser__browser_read', {}, 'https://example.com/')).toBe(null);
    expect(decide('WebFetch', { url: 'https://metabase.acme.example/api/user/current' })).not.toBe(null);
  });

  it('protects Metabase and Datadog hosts from the shell and the browser', () => {
    const hosts = protectedHostsOf({ envs: { prod: { metabaseUrl: 'https://metabase.acme.example', datadogUrl: 'https://app.datadoghq.eu' } } });
    expect(hosts).toEqual(['metabase.acme.example', 'app.datadoghq.eu']);
    expect(secureToolDecision('Bash', { command: 'curl https://app.datadoghq.eu/api/v2/logs/events' }, { metabaseHosts: hosts })).not.toBe(null);
    expect(secureToolDecision('mcp__browser__browser_read', {}, { metabaseHosts: hosts, browserUrl: 'https://app.datadoghq.eu/logs' })).not.toBe(null);
  });

  it('blocks every Datadog connector tool', () => {
    expect(decide('mcp__claude_ai_Datadog__search_datadog_logs', {})).not.toBe(null);
    expect(decide('mcp__claude_ai_Datadog__execute_code', {})).not.toBe(null);
    expect(decide('mcp__forge__forge_list_prs', {})).toBe(null);
    expect(decide('mcp__secure__secure_sql', { sql: 'select 1' })).toBe(null);
  });

  it('returns a PreToolUse deny decision only when blocked', async () => {
    const guard = createSecureToolGuard({ metabaseHosts: HOSTS, currentBrowserUrl: () => '' });
    expect(await guard({ tool_name: 'Bash', tool_input: { command: 'kubectl get pods' } })).toEqual({});
    expect(await guard({ tool_name: 'Bash', tool_input: { command: 'psql' } })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: BLOCK_MESSAGE },
    });
  });
});

describe('secure sources config', () => {
  let dir;
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = null; });

  it('creates an empty secret-free config with mode 600 when missing', () => {
    dir = mkdtempSync(join(tmpdir(), 'deck-secure-'));
    const sources = loadSecureSources(dir);
    const file = secureSourcesPath(dir);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ projects: {} });
    expect(sources).toEqual({ projects: {} });
  });

  it('enables the gateway only for configured projects', () => {
    dir = mkdtempSync(join(tmpdir(), 'deck-secure-'));
    writeFileSync(secureSourcesPath(dir), JSON.stringify({ projects: { [PROJECT_ID]: { name: 'Acme', envs: {} } } }));
    expect(createSecureGateway({ projectId: 'other-project', configDir: dir })).toBe(null);
    const gateway = createSecureGateway({ projectId: PROJECT_ID, configDir: dir });
    expect(gateway.prompt).toContain('secure_sql');
    expect(typeof gateway.preToolUse).toBe('function');
    expect(gateway.createMcp()).toMatchObject({ type: 'sdk', name: 'deck-secure' });
  });

  it('validates Codex calls and masks Datadog output before returning it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'deck-secure-'));
    const config = {
      projects: {
        [PROJECT_ID]: { envs: { prod: { datadogUrl: 'https://app.datadoghq.eu' } } },
      },
    };
    writeFileSync(secureSourcesPath(dir), JSON.stringify(config));
    const datadogFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        result: { events: [{ event: { message: 'Authorization:[Bearer opaque-test-token]' } }] },
      }),
    });
    const gateway = createSecureGateway({ projectId: PROJECT_ID, configDir: dir, datadogFetch });
    const logs = gateway.codexTools.find((tool) => tool.name === 'secure_logs');
    expect(logs.inputSchema.required).toEqual(['env', 'grep']);
    expect(await logs.run({ env: 'prod' })).toMatchObject({ error: true });
    expect(datadogFetch).not.toHaveBeenCalled();
    const result = await logs.run({ env: 'prod', grep: '*' });
    expect(result.text).toContain('Authorization:[Bearer <REDACTED>]');
    expect(result.text).not.toContain('opaque-test-token');
    expect(gateway.checkTool('browser_navigate', { url: 'https://app.datadoghq.eu/logs' })).toMatchObject({ message: BLOCK_MESSAGE });
  });

  it('keeps the last valid config when the file becomes invalid', () => {
    dir = mkdtempSync(join(tmpdir(), 'deck-secure-'));
    const valid = { projects: { [PROJECT_ID]: { envs: { prod: { metabaseUrl: 'https://metabase.acme.example' } } } } };
    writeFileSync(secureSourcesPath(dir), JSON.stringify(valid));
    expect(loadSecureSources(dir)).toEqual(valid);
    expect(statSync(join(dir, SECURE_SOURCES_LAST_GOOD_FILE)).mode & 0o777).toBe(0o600);
    writeFileSync(secureSourcesPath(dir), '{ broken');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(loadSecureSources(dir)).toEqual(valid);
    rmSync(join(dir, SECURE_SOURCES_LAST_GOOD_FILE));
    expect(loadSecureSources(dir)).toEqual({ projects: {} });
    warn.mockRestore();
  });
});

describe('secure_sql_write', () => {
  const postgres = {
    service: 'db-pooler', port: 5432, database: 'acme', user: 'service', secret: 'db-credentials',
    userKey: null, passwordKey: 'db-credentials-password',
  };
  const pgEnv = { kubeContext: 'ctx', namespace: 'backend', postgres };
  const config = {
    envs: {
      dev: { ...pgEnv, allowWrite: true },
      staging: { ...pgEnv, allowWrite: true },
      qa: { ...pgEnv },
      prod: { ...pgEnv, allowWrite: true },
      reporting: { metabaseUrl: 'https://m.example', metabaseDatabaseId: 2, allowWrite: true },
    },
  };

  it('enables writes only on opted-in non-prod Postgres envs', () => {
    expect(writableEnvs(config)).toEqual(['dev', 'staging']);
    expect(writableEnvs({ envs: { dev: pgEnv } })).toEqual([]);
  });

  it('accepts migrations with several statements and DO blocks', () => {
    const sql = "create table t(id int);\ninsert into t values (1);\ndo $$ begin perform 1; end $$;";
    expect(validateWriteSql(sql)).toBe(sql.replace(/;$/, ''));
    expect(validateWriteSql("update t set note = 'begin; commit' where id = 1")).toContain("'begin; commit'");
    expect(validateWriteSql('create temp table p(a int) on commit drop')).toContain('on commit drop');
  });

  it('rejects transaction control, role changes, server file access and meta-commands', () => {
    expect(() => validateWriteSql('insert into t values (1); commit; drop table t')).toThrow(/transaction control/);
    expect(() => validateWriteSql('create role x')).toThrow(/role or user/);
    expect(() => validateWriteSql('set role postgres')).toThrow(/role or user/);
    expect(() => validateWriteSql('alter system set x = 1')).toThrow(/ALTER SYSTEM/);
    expect(() => validateWriteSql("copy t from program 'id'")).toThrow(/server-side/);
    expect(() => validateWriteSql('select 1 \\! id')).toThrow(/Backslashes/);
    expect(() => validateWriteSql(' ; ')).toThrow(/Empty/);
  });

  it('refuses envs without write access before touching Kubernetes', async () => {
    const runCommand = vi.fn();
    for (const env of ['qa', 'prod', 'reporting']) {
      await expect(runSecureSqlWrite({ env, sql: 'delete from t' }, { config, masker: createMasker(), runCommand }))
        .rejects.toThrow(/Writes are not enabled/);
    }
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('rehydrates tokens, commits the script and masks the output', async () => {
    const masker = createMasker();
    masker.maskText('contact jane@example.com');
    const runCommand = vi.fn(async (file, args) => {
      if (file === 'kubectl') return { stdout: Buffer.from('s3cr3t-pw').toString('base64') };
      const commands = args.flatMap((arg, i) => (args[i - 1] === '-c' ? [arg] : []));
      expect(commands[0]).toBe('BEGIN');
      expect(commands[3]).toBe("update users set active = false where email = 'jane@example.com' returning email");
      expect(commands.at(-1)).toBe('COMMIT');
      const nonce = /DECK_BEGIN_(\w+)/.exec(args.join(' '))[1];
      return { stdout: `BEGIN\nDECK_BEGIN_${nonce}\nemail\njane@example.com\nUPDATE 1\nDECK_END_${nonce}\nCOMMIT\n` };
    });
    const text = await runSecureSqlWrite(
      { env: 'staging', sql: "update users set active = false where email = '<EMAIL_1>' returning email" },
      { config, masker, runCommand, spawnImpl: fakeSpawn() },
    );
    expect(text).toBe('Committed on staging.\nemail\n<EMAIL_1>\nUPDATE 1');
  });

  it('adds the write tool only when a writable env exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deck-secure-write-'));
    try {
      const file = secureSourcesPath(dir);
      writeFileSync(file, JSON.stringify({ projects: { p1: { envs: { dev: { ...pgEnv, allowWrite: true } } }, p2: { envs: { dev: pgEnv } } } }));
      const names = (projectId) => createSecureGateway({ configDir: dir, projectId }).codexTools.map((t) => t.name);
      expect(names('p1')).toEqual(['secure_sql', 'secure_logs', 'secure_sql_write']);
      expect(names('p2')).toEqual(['secure_sql', 'secure_logs']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
