const TEXT_BLOCK_TYPES = new Set(['text', 'input_text', 'output_text', 'inputText', 'outputText']);
const IMAGE_BLOCK_TYPES = new Set(['image', 'input_image', 'output_image', 'inputImage', 'outputImage']);

function isContentBlock(value) {
  return !!value
    && typeof value === 'object'
    && (TEXT_BLOCK_TYPES.has(value.type) || IMAGE_BLOCK_TYPES.has(value.type));
}

function contentBlockText(block) {
  if (TEXT_BLOCK_TYPES.has(block.type)) return typeof block.text === 'string' ? block.text : '';
  if (IMAGE_BLOCK_TYPES.has(block.type)) return '[image]';
  return '';
}

export function toolResultText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);

  if (Array.isArray(value)) {
    if (value.every(isContentBlock)) return value.map(contentBlockText).join('');
    return value.map(toolResultText).filter(Boolean).join('\n');
  }

  if (typeof value === 'object') {
    if (isContentBlock(value)) return contentBlockText(value);
    if ('content' in value) return toolResultText(value.content);
    if ('output' in value) return toolResultText(value.output);
    if (typeof value.text === 'string') return value.text;
    try { return JSON.stringify(value, null, 2); }
    catch { return '[unserializable tool result]'; }
  }

  return String(value);
}
