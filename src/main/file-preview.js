import { readFileSync, statSync } from 'node:fs';
import { fileTypeForPath } from '../shared/file-types.js';

export const MAX_TEXT_PREVIEW_SIZE = 3 * 1024 * 1024;
export const MAX_MEDIA_PREVIEW_SIZE = 32 * 1024 * 1024;
export const MAX_ATTACHMENT_SIZE = 25 * 1024 * 1024;

export function readFilePayload(filePath, maxMediaSize = MAX_MEDIA_PREVIEW_SIZE) {
  const st = statSync(filePath);
  const detected = fileTypeForPath(filePath);
  const mediaKind = ['image', 'pdf', 'audio', 'video'].includes(detected.kind);

  if (mediaKind) {
    if (st.size > maxMediaSize) return { ...detected, tooLarge: true, size: st.size };
    if (detected.extension === 'svg') {
      const content = readFileSync(filePath, 'utf8');
      return { ...detected, data: Buffer.from(content).toString('base64'), content, size: st.size };
    }
    return { ...detected, data: readFileSync(filePath).toString('base64'), size: st.size };
  }

  if (st.size > MAX_TEXT_PREVIEW_SIZE) {
    if (detected.kind === 'binary' && st.size <= maxMediaSize) return { ...detected, binary: true, size: st.size };
    return { ...detected, tooLarge: true, size: st.size };
  }
  const buf = readFileSync(filePath);
  if (!buf.includes(0)) {
    return { ...detected, kind: 'text', mimeType: 'text/plain', content: buf.toString('utf8'), size: st.size };
  }
  return { ...detected, kind: 'binary', binary: true, size: st.size };
}

export function readAttachmentPayload(filePath) {
  const result = readFilePayload(filePath, MAX_ATTACHMENT_SIZE);
  if (result.tooLarge) {
    const limit = result.kind === 'text' ? '3MB for text files' : '25MB';
    return { ...result, error: `too large (>${limit})` };
  }
  return {
    ...result,
    mediaType: result.mimeType,
    isImage: result.kind === 'image' && result.agentImage,
    previewKind: result.kind,
    text: result.kind === 'text' ? result.content : '',
  };
}
