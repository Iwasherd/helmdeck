// User preferences. Kept renderer-local for now; localStorage avoids touching the project store
// and keeps preferences shared across projects.
export const STT_LANG_KEY = 'deck.sttLanguage';
export const STT_LANGS = [
  { value: 'ru', label: 'Russian', hint: 'Recognize speech as Russian.' },
  { value: 'en', label: 'English', hint: 'Recognize speech as English.' },
  { value: 'es', label: 'Spanish', hint: 'Recognize speech as Spanish.' },
  { value: 'uk', label: 'Ukrainian', hint: 'Recognize speech as Ukrainian.' },
  { value: 'pl', label: 'Polish', hint: 'Recognize speech as Polish.' },
  { value: 'cs', label: 'Czech', hint: 'Recognize speech as Czech.' },
];

function stored(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}

function validSttLanguage(value) {
  return STT_LANGS.some((l) => l.value === value) ? value : 'ru';
}

export const prefs = $state({
  open: false,
  accent: 'green',
  density: 'comfortable',
  sttLanguage: validSttLanguage(stored(STT_LANG_KEY, 'ru')),
});

export function setSttLanguage(lang) {
  const next = validSttLanguage(lang);
  prefs.sttLanguage = next;
  try { localStorage.setItem(STT_LANG_KEY, next); } catch { /* localStorage unavailable in tests */ }
  return next;
}

export function sttLanguage() {
  return validSttLanguage(prefs.sttLanguage);
}

export function sttLanguageLabel(lang = prefs.sttLanguage) {
  return STT_LANGS.find((l) => l.value === lang)?.label || lang || 'Russian';
}
