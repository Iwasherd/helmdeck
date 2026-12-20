import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { MAX_TEXT_PREVIEW_SIZE, readAttachmentPayload, readFilePayload } from './file-preview.js';

const dirs = [];
function fixture(name, content) {
  const dir = mkdtempSync(join(tmpdir(), 'deck-preview-'));
  dirs.push(dir);
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('file preview payloads', () => {
  it('reads text files as editable UTF-8 content', () => {
    const result = readFilePayload(fixture('notes.txt', 'first\nsecond\n'));
    expect(result).toMatchObject({ kind: 'text', content: 'first\nsecond\n', mimeType: 'text/plain' });
  });

  it('returns image data for the viewer and attachment metadata for the agent', () => {
    const path = fixture('sample.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(readFilePayload(path)).toMatchObject({ kind: 'image', mimeType: 'image/png', data: 'iVBORw==' });
    expect(readAttachmentPayload(path)).toMatchObject({ previewKind: 'image', isImage: true, mediaType: 'image/png' });
  });

  it('keeps unknown binary files attachable by path without pretending they are text', () => {
    const result = readAttachmentPayload(fixture('archive.bin', Buffer.from([1, 0, 2, 0])));
    expect(result).toMatchObject({ kind: 'binary', previewKind: 'binary', binary: true });
    expect(result.error).toBeUndefined();
  });

  it('rejects text that is too large to safely inject into a prompt', () => {
    const result = readAttachmentPayload(fixture('large.txt', Buffer.alloc(MAX_TEXT_PREVIEW_SIZE + 1, 65)));
    expect(result.error).toContain('3MB for text files');
  });
});
