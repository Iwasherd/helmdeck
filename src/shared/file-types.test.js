import { describe, expect, it } from 'vitest';
import { fileExtension, fileIconForKind, fileTypeForPath, formatFileSize } from './file-types.js';

describe('file types', () => {
  it('classifies browser-previewable files and text', () => {
    expect(fileTypeForPath('/tmp/photo.AVIF')).toMatchObject({ kind: 'image', mimeType: 'image/avif' });
    expect(fileTypeForPath('notes.txt')).toMatchObject({ kind: 'text', mimeType: 'text/plain' });
    expect(fileTypeForPath('report.pdf')).toMatchObject({ kind: 'pdf', mimeType: 'application/pdf' });
    expect(fileTypeForPath('clip.webm')).toMatchObject({ kind: 'video', mimeType: 'video/webm' });
    expect(fileTypeForPath('archive.zip')).toMatchObject({ kind: 'binary' });
  });

  it('keeps only API-supported image formats marked as agent images', () => {
    expect(fileTypeForPath('photo.png').agentImage).toBe(true);
    expect(fileTypeForPath('drawing.svg').agentImage).toBe(false);
  });

  it('formats extensions, icons and sizes for the UI', () => {
    expect(fileExtension('C:\\tmp\\README.md')).toBe('md');
    expect(fileIconForKind('audio')).toBe('i-lucide-audio-lines');
    expect(formatFileSize(1536)).toBe('2 KB');
  });
});
