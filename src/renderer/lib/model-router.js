// Auto model router by request (Auto mode). Pure heuristic, no extra calls:
// trivial → haiku (cheap), complex/project-wide → opus, everything else → sonnet (workhorse).
// Idea: Opus only where it is really needed, not "one model for everything".

const TRIVIAL = /^\s*(да|нет|ок|окей|ага|yes|no|ok|okay|sure|thanks|thank you|спасибо|go|continue|continue\.|продолжай|proceed|stop|стоп|yep|nope|next|дальше|готово|done|good|gut|норм|nice|👍|hi|hello|привет)\s*[.!?)…]*\s*$/i;

// no outer \b — JS \b does not understand Cyrillic; boundaries are kept inline where needed
const SIMPLE = /(typo|опечат|rename|переимен|reformat|format|prettier|lint|eslint|comment|коммент|docstring|readme|gitignore|bump version|changelog)/i;

const HARD = /(architect|архитектур|design\b|спроектир|refactor|рефактор|debug|root cause|почему|why (is|does|do|are|did)|race condition|concurren|deadlock|optimi[sz]e|оптимиз|performance|производительн|security|безопасн|vulnerab|уязвим|migrat|миграц|redesign|trade-?off|algorithm|алгоритм|complex|сложн|across the (code|repo|project)|по всему (проекту|коду)|end[- ]to[- ]end|plan\b|спланир|strateg|стратег|reason about|prove|докажи|edge case)/i;

const CODEY = /[{};]|=>|function\s|class\s|def\s|import\s|=== |!== /;

/**
 * @param {string} text — text of the user message
 * @returns {'haiku'|'sonnet'|'opus'}
 */
export function classifyModel(text) {
  const t = (text || '').trim();
  if (!t) return 'sonnet';
  // very short acknowledgement/remark without code → cheapest
  if (TRIVIAL.test(t)) return 'haiku';
  if (t.length < 24 && !CODEY.test(t)) return 'haiku';
  // explicit mechanical trivia
  if (SIMPLE.test(t) && t.length < 240 && !HARD.test(t)) return 'haiku';
  // complex/project-wide/long → maximum
  if (HARD.test(t) || t.length > 1500) return 'opus';
  // everything else — the working mid-tier model
  return 'sonnet';
}
