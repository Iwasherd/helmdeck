function normalizeExt(filePathOrExt = '') {
  const value = String(filePathOrExt || '').toLowerCase();
  if (!value) return '';
  if (value.startsWith('.') && !value.includes('/') && !value.includes('\\')) return value;
  const name = value.split(/[\\/]/).pop() || '';
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(idx) : '';
}

function isGo(filePathOrExt) {
  return normalizeExt(filePathOrExt) === '.go';
}

export function breakpointLineProblem(raw, filePathOrExt = '') {
  const line = String(raw || '').trim();
  if (!line) return 'empty line';
  if (/^(\/\/|\/\*|\*|#)/.test(line)) return 'comment line';
  if (/^[{}()[\],.;]+$/.test(line)) return 'syntax-only line';
  if (/^[}\])]+[),;]*$/.test(line)) return 'closing delimiter line';

  if (isGo(filePathOrExt)) {
    if (/^(package|import)\b/.test(line)) return 'declaration-only line';
    return '';
  }

  if (/^(import|export\s+type|type|interface|declare|namespace)\b/.test(line)) return 'declaration-only line';
  if (/^(public|private|protected|readonly|static)\s+\w+\??\s*[:=]/.test(line)) return 'object/class field line';
  if (/^(['"`][^'"`]+['"`]|[A-Za-z_$][\w$-]*)\??\s*:\s*.+,?$/.test(line)) return 'object/property literal line';
  if (/^(['"`][^'"`]+['"`]|[A-Za-z_$][\w$-]*)\s*,?$/.test(line)) return 'literal-only line';
  return '';
}

function codeWithoutStrings(raw, state) {
  let out = '';
  let quote = state.quote || '';
  let blockComment = !!state.blockComment;
  let escaped = false;
  const line = String(raw || '');
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1] || '';
    if (blockComment) {
      if (ch === '*' && next === '/') { blockComment = false; i += 1; }
      out += ' ';
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '/') break;
    if (ch === '/' && next === '*') { blockComment = true; out += ' '; i += 1; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; out += ' '; continue; }
    out += ch;
  }
  state.quote = quote === '`' ? quote : '';
  state.blockComment = blockComment;
  return out;
}

function braceKind(code, index) {
  const before = code.slice(0, index).trim();
  if (/(^|[=(:,\[])\s*$/.test(before)) return 'object';
  if (/\b(return|yield)\s*$/.test(before)) return 'object';
  if (/=>\s*$/.test(before)) return 'block';
  return 'block';
}

export function contextBeforeLineProblem(getLine, lineNumber, filePathOrExt = '') {
  if (isGo(filePathOrExt)) return '';
  const stack = [];
  const state = { quote: '', blockComment: false };
  for (let n = 1; n < lineNumber; n += 1) {
    const code = codeWithoutStrings(getLine(n), state);
    for (let i = 0; i < code.length; i += 1) {
      const ch = code[i];
      if (ch === '{') stack.push({ ch, kind: braceKind(code, i) });
      else if (ch === '[' || ch === '(') stack.push({ ch, kind: ch });
      else if (ch === '}' || ch === ']' || ch === ')') {
        const open = ch === '}' ? '{' : ch === ']' ? '[' : '(';
        for (let j = stack.length - 1; j >= 0; j -= 1) {
          const item = stack.pop();
          if (item?.ch === open) break;
        }
      }
    }
  }
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i].ch === '{') return stack[i].kind === 'object' ? 'inside object literal' : '';
  }
  return '';
}

export function breakpointProblemForLine({ getLine, lineNumber, filePath = '' }) {
  const contextProblem = contextBeforeLineProblem(getLine, lineNumber, filePath);
  if (contextProblem) return contextProblem;
  return breakpointLineProblem(getLine(lineNumber), filePath);
}
