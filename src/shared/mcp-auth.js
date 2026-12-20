const URL_PATTERN = /https?:\/\/[^\s'"<>]+/gi;
const AUTH_SIGNAL = /(?:^|[./?&#=_-])(?:oauth|authorize|authorization|auth|authenticate|authentication|login|signin|sign-in|connect|callback)(?:$|[./?&#=_-])/i;
const AUTH_CONTEXT = /\b(?:oauth|authoriz(?:e|ation)|authenticat(?:e|ion)|log[ -]?in|sign[ -]?in)\b/i;

function cleanUrl(value) {
  return String(value || '').replace(/[),.;]+$/, '');
}

export function isInternalCodexBackendUrl(value) {
  try {
    const url = new URL(cleanUrl(value));
    return url.hostname.toLowerCase() === 'chatgpt.com'
      && /^\/backend-api\/codex(?:\/|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

export function mcpAuthUrlFromStderr(value) {
  const text = String(value || '');
  const contextSignalsAuth = AUTH_CONTEXT.test(text);
  for (const match of text.matchAll(URL_PATTERN)) {
    const candidate = cleanUrl(match[0]);
    if (isInternalCodexBackendUrl(candidate)) continue;
    try {
      const url = new URL(candidate);
      const urlSignalsAuth = AUTH_SIGNAL.test(`${url.hostname}${url.pathname}${url.search}${url.hash}`);
      if (urlSignalsAuth || contextSignalsAuth) return candidate;
    } catch {
      // Ignore malformed stderr fragments. A later complete chunk can still be handled.
    }
  }
  return '';
}

export function isInternalCodexAuthRecord(record) {
  if (!record
      || record.kind !== 'bubble'
      || record.cls !== 'info'
      || typeof record.text !== 'string'
      || !/^🔑 MCP auth link\b/.test(record.text)) return false;
  return [...record.text.matchAll(URL_PATTERN)].some((match) => isInternalCodexBackendUrl(match[0]));
}
