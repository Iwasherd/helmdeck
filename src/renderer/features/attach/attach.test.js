import { describe, it, expect, beforeEach } from 'vitest';
import { attachStore } from './model.svelte.js';
import { isAttachableFile, isMediaFile, fileIcon, toggleSelect, onAttachQuery } from './attach.js';

beforeEach(() => Object.assign(attachStore, { open: false, current: '/', entries: [], showHidden: false, selected: [], query: '', recent: [] }));

describe('attach logic', () => {
  it('classifies previewable media while allowing text attachments', () => {
    expect(isMediaFile('a.png')).toBe(true);
    expect(isMediaFile('a.PDF')).toBe(true);
    expect(isMediaFile('a.svg')).toBe(true);
    expect(isMediaFile('a.txt')).toBe(false);
    expect(isMediaFile('noext')).toBe(false);
    expect(isAttachableFile('a.txt')).toBe(true);
    expect(isAttachableFile('noext')).toBe(true);
  });

  it('fileIcon reflects the file category', () => {
    expect(fileIcon('a.jpg')).toBe('i-lucide-image');
    expect(fileIcon('a.pdf')).toBe('i-lucide-file-text');
    expect(fileIcon('a.txt')).toBe('i-lucide-file-code-2');
  });

  it('toggleSelect adds then removes a path', () => {
    toggleSelect('/x.png');
    expect(attachStore.selected).toEqual(['/x.png']);
    toggleSelect('/x.png');
    expect(attachStore.selected).toEqual([]);
  });

  it('onAttachQuery sets the in-folder filter', () => {
    onAttachQuery('logo');
    expect(attachStore.query).toBe('logo');
  });
});
