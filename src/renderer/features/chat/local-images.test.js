import { describe, expect, it, vi } from 'vitest';
import { createLocalImageLoader, isLocalImageSrc, localFilePath, localImagePath } from './local-images.js';

describe('chat local images', () => {
  it('treats absolute, relative and file URLs as local, and schemes as remote', () => {
    expect(isLocalImageSrc('/home/u/shot.png')).toBe(true);
    expect(isLocalImageSrc('output/chart.png')).toBe(true);
    expect(isLocalImageSrc('file:///home/u/shot.png')).toBe(true);
    expect(isLocalImageSrc('https://example.com/a.png')).toBe(false);
    expect(isLocalImageSrc('data:image/png;base64,AAAA')).toBe(false);
    expect(isLocalImageSrc('blob:app://local/1')).toBe(false);
    expect(isLocalImageSrc('//cdn.example.com/a.png')).toBe(false);
  });

  it('resolves project-relative image paths against the project directory', () => {
    expect(localImagePath('output/chart.png', '/repo')).toBe('/repo/output/chart.png');
    expect(localImagePath('./output/../shots/a%20b.png', '/repo/')).toBe('/repo/shots/a b.png');
    expect(localImagePath('output/chart.png', '')).toBeNull();
  });

  it('keeps absolute and file URL image paths', () => {
    expect(localImagePath('/abs/path/to/file.png', '/repo')).toBe('/abs/path/to/file.png');
    expect(localImagePath('file:///abs/path/to/file%201.jpg', '/repo')).toBe('/abs/path/to/file 1.jpg');
  });

  it('resolves chat file links of any type against the project directory', () => {
    expect(localFilePath('chats-preview.html', '/proj')).toBe('/proj/chats-preview.html');
    expect(localFilePath('output/report.pdf#page=2', '/proj/')).toBe('/proj/output/report.pdf');
    expect(localFilePath('/abs/a.html', '')).toBe('/abs/a.html');
    expect(localFilePath('file:///abs/my%20doc.html', '')).toBe('/abs/my doc.html');
    expect(localFilePath('chats-preview.html', '')).toBeNull();
    for (const href of ['https://x.test/a.html', 'mailto:a@b.c', '#section', '//cdn.test/a.js']) {
      expect(localFilePath(href, '/proj')).toBeNull();
    }
  });

  it('refuses paths that are not image files', () => {
    expect(localImagePath('/home/u/.ssh/id_rsa', '/repo')).toBeNull();
    expect(localImagePath('/etc/passwd', '/repo')).toBeNull();
    expect(localImagePath('notes.md', '/repo')).toBeNull();
  });

  it('loads an image file as a data URL and reuses it while streaming', async () => {
    const readFile = vi.fn(async () => ({ kind: 'image', mimeType: 'image/png', data: 'AAAA' }));
    const load = createLocalImageLoader({ readFile, projectDir: () => '/repo' });

    await expect(load('output/chart.png')).resolves.toBe('data:image/png;base64,AAAA');
    await expect(load('/repo/output/chart.png')).resolves.toBe('data:image/png;base64,AAAA');
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readFile).toHaveBeenCalledWith('/repo/output/chart.png');
  });

  it('reads the file again after the cache time passes', async () => {
    let t = 0;
    const readFile = vi.fn(async () => ({ kind: 'image', mimeType: 'image/png', data: 'AAAA' }));
    const load = createLocalImageLoader({ readFile, ttlMs: 100, now: () => t });

    await load('/a.png');
    t = 150;
    await load('/a.png');
    expect(readFile).toHaveBeenCalledTimes(2);
  });

  it('returns null for missing, too large, or non-image files', async () => {
    const readFile = vi.fn()
      .mockRejectedValueOnce(new Error('ENOENT'))
      .mockResolvedValueOnce({ kind: 'image', mimeType: 'image/png', tooLarge: true });
    const load = createLocalImageLoader({ readFile });

    await expect(load('/missing.png')).resolves.toBeNull();
    await expect(load('/huge.png')).resolves.toBeNull();
    await expect(load('/etc/passwd')).resolves.toBeNull();
    expect(readFile).toHaveBeenCalledTimes(2);
  });
});
