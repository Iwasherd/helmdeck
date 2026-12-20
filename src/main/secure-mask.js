// Deterministic masking for the secure data gateway. Real personal values are replaced by stable
// pseudonym tokens (<IBAN_1>, <EMAIL_2>, ...). The token map lives only in memory of one masker
// instance (one per agent session); it is never written to disk or logged.

const TOKEN_KINDS = ['NAME', 'EMAIL', 'PHONE', 'IBAN', 'ACCOUNT', 'CARD', 'ADDR', 'DOB', 'ID_DOC', 'IP'];
// Account-like tokens carry the last 4 characters (<IBAN_3…0021>) so the agent can match an account
// referred to by its ending. The agent may pass a token back with or without that suffix.
const TOKEN_RE = new RegExp(`<(${TOKEN_KINDS.join('|')})_(\\d+)(?:…[A-Z0-9]{1,4})?>`, 'g');
const SUFFIX_KINDS = new Set(['IBAN', 'CARD', 'ACCOUNT']);
const HIDDEN = 'HIDDEN';

const UUID_RE = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;
const BEARER_RE = /\bBearer[ \t]+[A-Za-z0-9._~+/-]+=*/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// Compact or 4-char grouped IBAN candidates; each is validated with mod-97 before masking.
const IBAN_RE = /\b[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,4})?)\b/g;
// Card PAN candidates: 13-19 digits, optional single space/dash separators, issuer prefix 2-6
// (keeps epoch-millisecond timestamps and similar numeric ids out). Validated with Luhn.
const CARD_RE = /(?<![\d-])[2-6](?:[ -]?\d){12,18}(?![\d-])/g;
// International phone numbers only: leading +, 9-15 digits in total.
const PHONE_RE = /\+\d[\d ().-]{7,22}\d/g;

const HIDDEN_LAST_PARTS = new Set([
  'payload', 'body', 'raw', 'request', 'response', 'details', 'detail', 'comment', 'comments', 'note',
  'notes', 'description', 'message', 'messages', 'metadata', 'data', 'text',
]);
const NAME_EXACT = new Set([
  'name', 'first_name', 'last_name', 'full_name', 'middle_name', 'surname', 'given_name', 'family_name',
  'holder', 'cardholder', 'card_holder', 'holder_name', 'beneficiary', 'payer', 'sender', 'receiver',
  'recipient', 'username', 'user_name',
]);
const NAME_OWNERS = new Set([
  'first', 'last', 'middle', 'full', 'given', 'family', 'holder', 'cardholder', 'beneficiary', 'payer',
  'sender', 'receiver', 'recipient', 'customer', 'client', 'user', 'account', 'owner', 'contact', 'person',
]);
const ADDR_PARTS = new Set(['address', 'street', 'city', 'zip', 'zipcode', 'postal', 'postcode', 'addr']);
const ID_DOC_PARTS = new Set(['passport', 'nie', 'nif', 'dni', 'ssn', 'nin']);
const ID_DOC_EXACT = new Set([
  'document_number', 'document_no', 'doc_number', 'national_id', 'id_number', 'id_card', 'id_card_number',
  'identity_number', 'tax_id', 'tin',
]);
const PHONE_PARTS = new Set(['phone', 'msisdn', 'mobile', 'telephone', 'cellphone']);
const CARD_NUMBER_PARTS = new Set(['number', 'no', 'num', 'pan']);
const BOOLEAN_TEXT = new Set(['t', 'f', 'true', 'false']);

export function normalizeColumnName(name) {
  return String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// Column-name policy: returns a token kind for personal columns, 'HIDDEN' for free text, or null.
export function classifyColumn(name) {
  const col = normalizeColumnName(name);
  if (!col) return null;
  const parts = col.split('_');
  const last = parts[parts.length - 1];
  const has = (set) => parts.some((part) => set.has(part));
  if (parts.includes('email') || parts.includes('mail') && parts.includes('e')) return 'EMAIL';
  if (has(PHONE_PARTS)) return 'PHONE';
  if (parts.includes('iban')) return 'IBAN';
  if (/^(bank_)?(account|acct)_(number|no|num)$/.test(col) || col === 'bank_account') return 'ACCOUNT';
  if (parts.includes('pan') || col === 'card' || col === 'cardnumber'
    || (parts.includes('card') && CARD_NUMBER_PARTS.has(last))) return 'CARD';
  if (parts.includes('ip') || parts.includes('ipaddress')) return 'IP';
  if (has(ADDR_PARTS)) return 'ADDR';
  if (parts.includes('birth') || parts.includes('dob') || parts.includes('birthday')
    || parts.includes('birthdate')) return 'DOB';
  if (has(ID_DOC_PARTS) || ID_DOC_EXACT.has(col)) return 'ID_DOC';
  if (NAME_EXACT.has(col)) return 'NAME';
  if (last === 'name' && parts.slice(0, -1).some((part) => NAME_OWNERS.has(part))) return 'NAME';
  if (HIDDEN_LAST_PARTS.has(last)) return HIDDEN;
  return null;
}

export function luhnValid(value) {
  const digits = String(value || '').replace(/[ -]/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export function ibanValid(value) {
  const iban = String(value || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const digit of code) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

function canonicalKey(kind, value) {
  const text = String(value).trim();
  if (kind === 'IBAN' || kind === 'CARD' || kind === 'PHONE') return text.replace(/[\s().-]/g, '').toUpperCase();
  if (kind === 'EMAIL') return text.toLowerCase();
  return text.toLowerCase().replace(/\s+/g, ' ');
}

export function createMasker() {
  const byKind = new Map(); // kind -> Map(canonical key -> token)
  const byToken = new Map(); // base token <KIND_n> -> real value (first seen form)
  const displayToken = new Map(); // base token -> token shown to the agent
  const counters = new Map();
  // Tokens substituted into agent input. Their real values are scrubbed from any later output
  // (errors echoing the query, log lines matching a grep) even where no regex would catch them.
  const rehydrated = new Set();
  let knownValues = null; // cached [real, token] list sorted longest first

  function tokenFor(kind, value) {
    const key = canonicalKey(kind, value);
    if (!byKind.has(kind)) byKind.set(kind, new Map());
    const map = byKind.get(kind);
    if (map.has(key)) return map.get(key);
    const next = (counters.get(kind) || 0) + 1;
    counters.set(kind, next);
    const base = `<${kind}_${next}>`;
    const token = SUFFIX_KINDS.has(kind) && key.length > 4 ? `<${kind}_${next}…${key.slice(-4)}>` : base;
    map.set(key, token);
    byToken.set(base, String(value).trim());
    displayToken.set(base, token);
    return token;
  }

  function knownList() {
    if (!knownValues) {
      knownValues = [...rehydrated]
        .map((base) => [displayToken.get(base), byToken.get(base)])
        .filter(([, real]) => real.length >= 3)
        // Also scrub the SQL-escaped form (O''Brien) that a database error may echo.
        .flatMap(([token, real]) => (real.includes("'") ? [[real, token], [real.replace(/'/g, "''"), token]] : [[real, token]]))
        .sort((a, b) => b[0].length - a[0].length);
    }
    return knownValues;
  }

  function replaceKnown(text) {
    let out = text;
    for (const [real, token] of knownList()) {
      if (out.includes(real)) out = out.split(real).join(token);
    }
    return out;
  }

  function maskIbans(text) {
    return text.replace(IBAN_RE, (match) => {
      // A grouped candidate may swallow a trailing word ("... 1332 USD"): drop groups until valid.
      const groups = match.split(' ');
      for (let n = groups.length; n >= 1; n -= 1) {
        const candidate = groups.slice(0, n).join(' ');
        if (candidate.replace(/ /g, '').length < 15) break;
        if (ibanValid(candidate)) return tokenFor('IBAN', candidate) + (n < groups.length ? ` ${groups.slice(n).join(' ')}` : '');
      }
      return match;
    });
  }

  function maskSegment(segment) {
    let out = replaceKnown(segment);
    out = out.replace(EMAIL_RE, (match) => tokenFor('EMAIL', match));
    out = maskIbans(out);
    out = out.replace(CARD_RE, (match) => (luhnValid(match) ? tokenFor('CARD', match) : match));
    out = out.replace(PHONE_RE, (match) => {
      // The candidate may run into following numbers ("+34 612 345 678 2026"): drop trailing groups.
      const groups = match.split(' ');
      for (let n = groups.length; n >= 1; n -= 1) {
        const candidate = groups.slice(0, n).join(' ');
        const digits = candidate.replace(/\D/g, '').length;
        if (digits < 9) break;
        if (digits <= 15) return tokenFor('PHONE', candidate) + (n < groups.length ? ` ${groups.slice(n).join(' ')}` : '');
      }
      return match;
    });
    return out;
  }

  // Free text stays hidden, but account numbers inside it get their tokens so the agent can still
  // link a payment description to an IBAN or card seen elsewhere.
  function hiddenText(value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
    const found = new Set();
    for (const match of text.toUpperCase().matchAll(IBAN_RE)) {
      const groups = match[0].split(' ');
      for (let n = groups.length; n >= 1; n -= 1) {
        const candidate = groups.slice(0, n).join(' ');
        if (candidate.replace(/ /g, '').length < 15) break;
        if (ibanValid(candidate)) { found.add(tokenFor('IBAN', candidate)); break; }
      }
    }
    for (const match of text.matchAll(CARD_RE)) if (luhnValid(match[0])) found.add(tokenFor('CARD', match[0]));
    return `<HIDDEN_TEXT len=${text.length}>` + (found.size ? ` [contains ${[...found].join(' ')}]` : '');
  }

  // Masks free text: UUIDs are kept verbatim, everything else goes through value regexes.
  function maskText(input) {
    const text = String(input ?? '').replace(BEARER_RE, 'Bearer <REDACTED>').replace(JWT_RE, '<REDACTED>');
    let out = '';
    let last = 0;
    for (const match of text.matchAll(UUID_RE)) {
      out += maskSegment(text.slice(last, match.index)) + match[0];
      last = match.index + match[0].length;
    }
    return out + maskSegment(text.slice(last));
  }

  // Masks one cell according to its column name, then by value patterns.
  function maskValue(column, value) {
    if (value === null || value === undefined) return value;
    // Booleans carry no personal data, even in a column named like one (`same_iban`). psql --csv sends t/f.
    if (typeof value === 'boolean' || BOOLEAN_TEXT.has(value)) return value;
    const kind = classifyColumn(column);
    if (kind === HIDDEN) return hiddenText(value);
    if (typeof value === 'object') return hiddenText(value);
    if (kind) {
      const text = String(value);
      return text.trim() ? tokenFor(kind, text) : text;
    }
    if (typeof value === 'number') {
      const masked = maskText(String(value));
      return masked === String(value) ? value : masked;
    }
    const text = String(value);
    const trimmed = text.trim();
    if (trimmed.length > 2 && ((trimmed.startsWith('{') && trimmed.endsWith('}'))
      || (trimmed.startsWith('[{') && trimmed.endsWith('}]')))) return hiddenText(text);
    return maskText(text);
  }

  // Replaces tokens with real values. In SQL mode single quotes are doubled so the value can be
  // placed inside a '...' literal. Unknown tokens throw: the agent must not invent pseudonyms.
  function rehydrate(input, { sqlQuote = false } = {}) {
    return String(input ?? '').replace(TOKEN_RE, (token, kind, n) => {
      const base = `<${kind}_${n}>`;
      if (!byToken.has(base)) throw new Error(`Unknown token ${token}: use only tokens returned by the secure tools in this session.`);
      if (!rehydrated.has(base)) {
        rehydrated.add(base);
        knownValues = null;
      }
      const real = byToken.get(base);
      return sqlQuote ? real.replace(/'/g, "''") : real;
    });
  }

  return { maskText, maskValue, rehydrate, tokenFor, size: () => byToken.size };
}
