// Trace & diagram: analyze a selected symbol or code block. Helmdeck builds a recursive
// caller-chain skeleton (ripgrep + enclosing-function heuristic); the agent verifies it
// and produces a Markdown report with mermaid diagrams. Reports are cached on disk per
// (project, symbol) and replayed from cache. The live report is captured through session
// state (s.traceCapture), consumed by the session-event effect handler.
import deck from '../../shared/ipc/deck.js';
import { state, sessionState, activeProject } from '../../entities/session/session.js';
import { send } from '../composer/composer.js';
import { addInfo, addBubble, addNode } from '../chat/ledger.js';
import { promptText } from '../../shared/ui/prompt.svelte.js';
import { rec } from '../../lib/chat-log.js';

// Replay a cached trace report into the chat with a "re-trace fresh" affordance.
function renderCachedTrace(symbol, filePath, entry) {
  const pid = state.activeId;
  const mins = Math.max(1, Math.round((Date.now() - entry.at) / 60000));
  addNode(pid, rec('traceCached', { symbol, filePath, mins }));
  addBubble(pid, 'assistant', entry.markdown); // report with diagrams
}

// Build a text caller-graph skeleton from edges to feed the agent.
function formatCallerChain(chain) {
  if (!chain || !chain.edges.length) return '(no callers found by scan — trace from the definition)';
  const byCallee = new Map();
  for (const e of chain.edges) {
    if (!byCallee.has(e.to)) byCallee.set(e.to, []);
    byCallee.get(e.to).push(`${e.from}  [${e.file}:${e.line}]`);
  }
  const lines = [];
  for (const [callee, callers] of byCallee) {
    lines.push(`${callee}  ← called by:`);
    for (const c of callers.slice(0, 12)) lines.push(`    ${c}`);
  }
  if (chain.entryPoints?.length) lines.push(`\nLikely entry points (no callers found): ${chain.entryPoints.join(', ')}`);
  if (chain.truncated) lines.push('\n(chain truncated — depth/size limit reached)');
  return lines.join('\n');
}

// Dispatcher: a single identifier -> symbol trace; a code block -> region analysis.
const TRACE_KW = new Set(['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch',
  'case', 'break', 'continue', 'new', 'this', 'class', 'extends', 'import', 'export', 'from', 'default',
  'async', 'await', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'in', 'of', 'do', 'void',
  'null', 'true', 'false', 'undefined', 'def', 'func', 'fn', 'pub', 'self', 'public', 'private', 'protected',
  'static', 'string', 'number', 'boolean', 'int', 'float', 'bool', 'type', 'interface', 'struct', 'enum']);
function isIdentifier(t) { return /^[A-Za-z_$][\w$]*$/.test(t); }
function extractDeclName(text) {
  const res = [
    /(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/,
    /(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)/,
    /\bdef\s+([A-Za-z0-9_]+)/, /\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)/, /\bfn\s+([A-Za-z0-9_]+)/,
    /\b(?:class|struct|interface|enum)\s+([A-Za-z0-9_$]+)/,
  ];
  for (const re of res) { const m = text.match(re); if (m) return m[1]; }
  return null;
}
function extractIdentifiers(text) {
  const set = new Set();
  for (const m of text.matchAll(/[A-Za-z_$][\w$]*/g)) {
    const w = m[0];
    if (w.length > 1 && !TRACE_KW.has(w)) set.add(w);
  }
  return [...set].slice(0, 40);
}
function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h).toString(36); }

export async function traceSymbol(input, filePath, force = false, deep = false) {
  const trimmed = (input || '').trim();
  if (!trimmed || !state.activeId) return;
  if (isIdentifier(trimmed)) return traceSingleSymbol(trimmed, filePath, force, deep);
  return traceRegion(trimmed, filePath, force, deep);
}

// Arbitrary question / instruction about a selected code chunk.
export async function askAboutSelection(code, filePath) {
  if (!state.activeId) return;
  const p = activeProject();
  const s = sessionState(state.activeId);
  if (!s.running) { addInfo(state.activeId, 'Start a session first.'); return; }
  const question = await promptText('Ask about this code', {
    desc: 'Your question or instruction about the selected code',
    placeholder: 'e.g. explain this · find bugs · refactor · add tests · why is it slow?',
  });
  if (!question) return;
  const rel = p && filePath && filePath.startsWith(p.dir) ? filePath.slice(p.dir.length + 1) : (filePath || '');
  const body = code.length > 8000 ? `${code.slice(0, 8000)}\n… (truncated)` : code;
  const msg = `${question}\n\nRegarding this code${rel ? ` (from ${rel})` : ''}:\n\`\`\`\n${body}\n\`\`\``;
  send(msg, { label: `💬 ${question.slice(0, 60)}` });
}

// Analyze a selected code BLOCK (several lines / symbols).
async function traceRegion(text, filePath, force = false, deep = false) {
  const p = activeProject();
  if (!p) return;
  const s = sessionState(state.activeId);
  const primary = extractDeclName(text);
  const label = primary || 'selection';
  const cacheSym = primary || `sel:${hashStr(text)}`;
  const rel = filePath && filePath.startsWith(p.dir) ? filePath.slice(p.dir.length + 1) : (filePath || '');
  if (!force) {
    let cached = null;
    try { cached = await deck.traceGetReport(p.id, cacheSym); } catch { cached = null; }
    if (cached && cached.markdown) { renderCachedTrace(label, filePath, cached); return; }
  }
  if (!s.running) { addInfo(state.activeId, 'Start a session first.'); return; }
  // in deep mode we don't build a skeleton — the agent traces thoroughly on its own
  let chain = null;
  if (!deep && primary) { try { chain = await deck.traceCallers(p.dir, primary, { maxDepth: 6, maxNodes: 160 }); } catch { chain = null; } }
  const ids = extractIdentifiers(text);
  const body = text.length > 6000 ? `${text.slice(0, 6000)}\n… (truncated)` : text;
  const prompt =
    `${deep ? 'DEEP ' : ''}Analyze and visualize this selected code block${rel ? ` (from ${rel})` : ''}.\n\n` +
    '```\n' + body + '\n```\n\n' +
    (primary ? `Its main symbol appears to be \`${primary}\`.\n` : 'It is an arbitrary region (no single owning declaration).\n') +
    `Identifiers used in the block (functions/vars to consider): ${ids.join(', ')}\n\n` +
    (deep
      ? 'Trace EXHAUSTIVELY yourself — use Grep/Read across the whole project, do not rely on any precomputed skeleton. Follow every caller and callee to the real entry points; cover all branches/paths and edge cases.\n\n'
      : (chain ? 'Caller-chain skeleton for the main symbol (ripgrep + heuristic — verify it):\n```\n' + formatCallerChain(chain) + '\n```\n\n' : '')) +
    'Do this:\n' +
    '1. Explain what this block does.\n' +
    '2. **Callees**: what functions/services this block calls (outgoing) — follow into them where useful.\n' +
    (primary ? `3. **Callers**: ${deep ? 'trace' : 'verify & complete'} the chain UPWARD for \`${primary}\` to entry points.\n` : '3. Where is this code reached from (callers of the enclosing function)?\n') +
    '4. Key variables / data and how they flow.\n\n' +
    'Then output a Markdown report:\n\n' +
    '## What it does\n\n' +
    '## Business view\nMeaning for the product + a Mermaid diagram (business steps).\n\n' +
    '## Flow & call graph (engineering)\nMermaid diagrams: the block\'s internal flow AND the caller/callee graph, covering branches. Stable node ids; **after each** ```mermaid add a ```nodemap (JSON `{nodeId:"path:symbol"}`).\n\n' +
    '## Engineering summary\nDependencies, side effects, risks, ripple effects of changing this block.\n\n' +
    'Base everything strictly on the real code (read files as needed).';
  s.traceCapture = { projectId: p.id, symbol: cacheSym, buf: '' };
  send(prompt, { label: `${deep ? '🔬 Deep trace' : '🔭 Trace'} "${label}"` });
}

// Single-symbol trace: Helmdeck builds a recursive skeleton, the agent verifies & draws it.
async function traceSingleSymbol(symbol, filePath, force = false, deep = false) {
  if (!state.activeId) return;
  const p = activeProject();
  if (!p) return;
  const s = sessionState(state.activeId);
  // report from the disk cache
  if (!force) {
    let cached = null;
    try { cached = await deck.traceGetReport(p.id, symbol); } catch { cached = null; }
    if (cached && cached.markdown) { renderCachedTrace(symbol, filePath, cached); return; }
  }
  if (!s.running) { addInfo(state.activeId, 'Start a session first.'); return; }
  const rel = filePath && filePath.startsWith(p.dir) ? filePath.slice(p.dir.length + 1) : (filePath || '');
  // in deep mode we don't build a skeleton — the agent traces on its own
  let seed;
  if (deep) {
    seed = 'Trace EXHAUSTIVELY yourself — use Grep/Read across the WHOLE project, do not rely on any precomputed skeleton. Follow every caller recursively to the real entry points; cover all paths/branches and edge cases.';
  } else {
    let chain = null;
    try { chain = await deck.traceCallers(p.dir, symbol, { maxDepth: 6, maxNodes: 160 }); } catch { chain = null; }
    seed = 'I already built a recursive caller-chain skeleton (ripgrep + enclosing-function heuristic, multiple languages — may have small errors):\n```\n' + formatCallerChain(chain) + '\n```';
  }
  const prompt =
    `${deep ? 'DEEP ' : ''}Trace and visualize the symbol **\`${symbol}\`**${rel ? ` (in ${rel})` : ''}.\n\n` +
    seed + '\n\n' +
    'Do this:\n' +
    `1. Read the definition of \`${symbol}\` and state what it is (function/class/method/variable).\n` +
    `2. ${deep ? 'Build' : 'Verify and complete'} the caller chain UPWARD ${deep ? 'from scratch' : 'using the skeleton'} — follow it recursively up to entry points (controllers/routes/CLI/main). Ignore comments/strings/unrelated same-name hits.\n` +
    '3. Identify ALL distinct call paths and branches (variability) and other functions involved.\n\n' +
    'Then output a Markdown report:\n\n' +
    `## What it is\nShort description of \`${symbol}\` and its role.\n\n` +
    '## Business view\nWhat these flows mean from a business/product perspective + a Mermaid diagram (business steps/actors).\n\n' +
    '## Call graph (engineering)\nOne or more Mermaid flowcharts of the caller chain up to the top, covering every path/branch. Give nodes stable ids; **immediately after each** ```mermaid block add a ```nodemap (JSON `{ nodeId: "path:symbol" }`). Use several diagrams if there are many paths.\n\n' +
    `## Engineering summary\nKey dependencies, side effects, risks, and how a change to \`${symbol}\` would ripple upward.\n\n` +
    'Base everything strictly on the real code.';
  // capture this turn's answer into the disk cache under (project, symbol)
  s.traceCapture = { projectId: p.id, symbol, buf: '' };
  send(prompt, { label: `${deep ? '🔬 Deep trace' : '🔭 Trace'} "${symbol}"` });
}
