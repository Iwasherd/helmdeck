import { normalizeReadOnlyAgentCommand, taskMetadataPathAllowed } from './task-metadata.js';

const text = (value, max = 4000) => String(value || '').trim().slice(0, max);
const list = (value, maxItems = 8, maxChars = 1200) => (
  Array.isArray(value) ? value.map((item) => text(item, maxChars)).filter(Boolean).slice(0, maxItems) : []
);

const VERDICTS = new Set(['pass', 'needs-work', 'blocked', 'uncertain']);
const REQUIREMENT_STATUSES = new Set(['satisfied', 'partial', 'missing', 'unclear']);
const FINDING_SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);

function normalizeRequirements(value) {
  if (!Array.isArray(value)) return [];
  return value.map((raw) => {
    const requirement = text(raw?.requirement, 3000);
    const status = text(raw?.status, 40).toLowerCase();
    const evidence = text(raw?.evidence, 5000);
    if (!requirement || !REQUIREMENT_STATUSES.has(status) || !evidence) return null;
    return { requirement, status, evidence };
  }).filter(Boolean).slice(0, 20);
}

function normalizeFindings(value, expectedPaths) {
  if (!Array.isArray(value)) return [];
  const expected = new Set(expectedPaths);
  return value.map((raw) => {
    const severity = text(raw?.severity, 40).toLowerCase();
    const title = text(raw?.title, 1000);
    const path = text(raw?.path, 2000).replaceAll('\\', '/');
    const lineValue = Number(raw?.line);
    const line = Number.isInteger(lineValue) && lineValue > 0 ? lineValue : null;
    const evidence = text(raw?.evidence, 6000);
    const recommendation = text(raw?.recommendation, 4000);
    if (!FINDING_SEVERITIES.has(severity) || !title || !evidence) return null;
    if (path && (path.startsWith('/') || path.split('/').includes('..') || (expected.size && !expected.has(path)))) return null;
    return { severity, title, path, line, evidence, recommendation };
  }).filter(Boolean).slice(0, 30);
}

function normalizeFileRecommendations(value) {
  if (!Array.isArray(value)) return [];
  return value.map((raw) => {
    if (typeof raw === 'string') {
      const title = text(raw, 2000);
      return title ? { title, reason: '', impact: '' } : null;
    }
    const title = text(raw?.title, 2000);
    const reason = text(raw?.reason, 4000);
    const impact = text(raw?.impact, 2000);
    return title && reason ? { title, reason, impact } : null;
  }).filter(Boolean).slice(0, 8);
}

export function normalizeSemanticReview(input, generatedAt = Date.now(), expectedPaths = []) {
  if (!input || typeof input !== 'object') throw new Error('Semantic review is missing');
  const overview = text(input.overview, 12_000);
  if (!overview) throw new Error('Semantic review is missing an overview');
  const rawVerdict = text(input.verdict, 40).toLowerCase();
  const verdict = VERDICTS.has(rawVerdict) ? rawVerdict : 'uncertain';
  const requirements = normalizeRequirements(input.requirements);
  const findings = normalizeFindings(input.findings, expectedPaths);
  const files = [];
  const seen = new Set();
  for (const raw of Array.isArray(input.files) ? input.files : []) {
    const path = text(raw?.path, 2000).replaceAll('\\', '/');
    if (!path || path.startsWith('/') || path.split('/').includes('..') || seen.has(path)) continue;
    const purpose = text(raw?.purpose || raw?.summary, 8000);
    const summary = text(raw?.summary || raw?.purpose, 8000);
    if (!summary) continue;
    seen.add(path);
    files.push({
      path,
      purpose,
      summary,
      changes: list(raw.changes, 12, 2000),
      rationale: list(raw.rationale, 8, 2000),
      recommendations: normalizeFileRecommendations(raw.recommendations),
      risks: list(raw.risks, 8, 1600),
      tests: list(raw.tests, 8, 1600),
    });
  }
  if (!files.length) throw new Error('Semantic review contains no file explanations');
  const expected = new Set(expectedPaths);
  const missing = [...expected].filter((path) => !seen.has(path));
  const unknown = files.map((file) => file.path).filter((path) => expected.size && !expected.has(path));
  if (missing.length) throw new Error(`Semantic review omitted changed files: ${missing.join(', ')}`);
  if (unknown.length) throw new Error(`Semantic review contains unchanged files: ${unknown.join(', ')}`);
  return { version: 3, verdict, overview, requirements, findings, files, generatedAt };
}

export function parseSemanticReviewOutput(output, generatedAt = Date.now(), expectedPaths = []) {
  const raw = String(output || '').trim();
  const candidates = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((match) => match[1]).reverse();
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1));
  let validationError = null;
  for (const candidate of candidates) {
    let parsed;
    try { parsed = JSON.parse(candidate); } catch { continue; }
    try { return normalizeSemanticReview(parsed, generatedAt, expectedPaths); }
    catch (error) { validationError = error; }
  }
  if (validationError) throw validationError;
  throw new Error('Semantic agent did not return a valid JSON review');
}

export function semanticReviewCommandAllowed(commandValue) {
  const command = normalizeReadOnlyAgentCommand(commandValue);
  if (!command || /[;&|`$><\n\r]/.test(command) || !taskMetadataPathAllowed(command)) return false;
  if (/^(pwd\b|ls(?:\s|$)|cat\s|head\s|tail\s|wc\s|rg(?:\s|$)|grep\s|sed\s+-n\b)/.test(command)) return true;
  return /^git\s+(?:status|diff|show|log|branch|ls-files|rev-parse|grep|blame|cat-file)\b/.test(command);
}
