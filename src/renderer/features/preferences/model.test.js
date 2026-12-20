import { afterEach, describe, expect, it } from 'vitest';
import { prefs, setSttLanguage, sttLanguage, sttLanguageLabel, STT_LANG_KEY } from './model.svelte.js';

afterEach(() => localStorage.removeItem(STT_LANG_KEY));

describe('preferences model', () => {
  it('persists and validates the STT language', () => {
    setSttLanguage('en');
    expect(prefs.sttLanguage).toBe('en');
    expect(sttLanguage()).toBe('en');
    expect(sttLanguageLabel()).toBe('English');
    expect(localStorage.getItem(STT_LANG_KEY)).toBe('en');

    setSttLanguage('xx');
    expect(sttLanguage()).toBe('ru');
    expect(localStorage.getItem(STT_LANG_KEY)).toBe('ru');
  });
});
