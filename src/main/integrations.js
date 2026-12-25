// Subscription integrations: which agent engines are installed, signed in and accepted by
// their provider. Every check and sign-in goes through the vendor's official CLI.
import { spawn as nodeSpawn } from 'node:child_process';
import { ENGINES } from '../shared/engines.js';
import { grokAccount, subscriptionEnv } from './acp.js';
import { AGENT_RUNTIMES, run as runCli, which } from './agent-updates.js';

const LOGIN_TIMEOUT_MS = 10 * 60_000;
const CHECK_TIMEOUT_MS = 30_000;

const LOGIN_ARGS = {
  claude: ['auth', 'login'],
  codex: ['login'],
  grok: ['login', '--oauth'],
  google: ['login'],
};

const active = (plan = '') => ({ state: 'active', plan, detail: '' });
const signedOut = () => ({ state: 'signed-out', plan: '', detail: '' });
const attention = (detail, plan = '') => ({ state: 'attention', plan, detail });

function outputOf(error) {
  return `${error?.stdout || ''}${error?.stderr || ''}`;
}

async function checkClaude({ cli, claudeUsage }) {
  // The command prints its JSON and exits with 1 when signed out.
  const status = JSON.parse(await cli(['auth', 'status']).catch((error) => error.stdout || Promise.reject(error)));
  if (!status.loggedIn) return signedOut();
  if (status.authMethod !== 'claude.ai') return attention(`Signed in with ${status.authMethod}, not with a Claude subscription.`);
  const plan = status.subscriptionType || '';
  try {
    const usage = await claudeUsage({ force: true });
    if (usage.error && usage.error.status !== 429) return attention(usage.error.message, plan);
  } catch (error) {
    // 429 means that Anthropic accepted the sign-in and only limits this check.
    if (error.status !== 429) return attention(error.message, plan);
  }
  return active(plan);
}

async function checkCodex({ cli, codexRateLimits }) {
  let status;
  try {
    status = await cli(['login', 'status']);
  } catch (error) {
    if (/not logged in/i.test(outputOf(error))) return signedOut();
    throw error;
  }
  if (!/chatgpt/i.test(status)) return attention('Signed in with an API key, not with a ChatGPT subscription.');
  const limits = await codexRateLimits({ force: true });
  return active(limits?.rateLimits?.planType || '');
}

async function checkGrok({ path, readGrokAccount }) {
  const { signedIn, plan } = await readGrokAccount(path);
  if (!signedIn) return signedOut();
  return plan ? active(plan) : attention('Signed in, but this account has no SuperGrok or X Premium Plus plan.');
}

async function checkGoogle({ cli }) {
  try {
    await cli(['login', '--status']);
  } catch (error) {
    if (/not signed in/i.test(outputOf(error))) return signedOut();
    throw error;
  }
  await cli(['usage', '--json']); // fails when Google does not accept the account
  return active();
}

const CHECKS = { claude: checkClaude, codex: checkCodex, grok: checkGrok, google: checkGoogle };

export function createIntegrations({
  claudeUsage, codexRateLimits, openUrl, onLoginUrl = () => {}, onSignedIn = () => {},
  findBinary = which, run = runCli, spawn = nodeSpawn, readGrokAccount = grokAccount,
}) {
  const logins = new Map(); // engine -> running sign-in process

  async function status(engine) {
    const path = await findBinary(AGENT_RUNTIMES[engine].bin);
    if (!path) return { engine, state: 'not-installed', plan: '', detail: '' };
    const cli = (args) => run(path, args, { env: subscriptionEnv(engine), timeout: CHECK_TIMEOUT_MS });
    try {
      return { engine, ...await CHECKS[engine]({ path, cli, claudeUsage, codexRateLimits, readGrokAccount }) };
    } catch (error) {
      return { engine, ...attention(error?.message || String(error)) };
    }
  }

  async function login(engine) {
    if (!LOGIN_ARGS[engine]) throw new Error(`Unknown integration: ${engine}`);
    const path = await findBinary(AGENT_RUNTIMES[engine].bin);
    if (!path) throw new Error(`${ENGINES[engine]} is not installed`);
    logins.get(engine)?.kill(); // a new click replaces a forgotten sign-in
    const child = spawn(path, LOGIN_ARGS[engine], { env: subscriptionEnv(engine), stdio: ['pipe', 'pipe', 'pipe'] });
    logins.set(engine, child);
    const timer = setTimeout(() => child.kill(), LOGIN_TIMEOUT_MS);
    let output = '';
    let url = '';
    const read = (data) => {
      output += data;
      // Wait for the character after the URL: a chunk can end in the middle of it.
      const found = url ? '' : output.match(/https:\/\/[^\s"'<>]+(?=\s)/)?.[0];
      if (!found) return;
      url = found;
      onLoginUrl(engine, url);
      // Without a terminal Grok only prints the link; the other CLIs open the browser.
      if (engine === 'grok') openUrl(url);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    try {
      const code = await new Promise((resolve, reject) => {
        child.on('error', reject);
        child.on('close', resolve);
      });
      if (logins.get(engine) !== child) return { ok: false, replaced: true };
      if (code !== 0) return { ok: false, error: code == null ? 'The sign-in was stopped.' : `The sign-in did not finish (exit code ${code}).` };
      onSignedIn(engine);
      return { ok: true };
    } finally {
      clearTimeout(timer);
      if (logins.get(engine) === child) logins.delete(engine);
    }
  }

  return {
    status,
    login,
    statuses: () => Promise.all(Object.keys(ENGINES).map(status)),
    cancelAll() { for (const child of logins.values()) child.kill(); },
  };
}
