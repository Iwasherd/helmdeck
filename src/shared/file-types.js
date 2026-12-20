const MIME_BY_EXT = Object.freeze({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
  ico: 'image/x-icon',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4',
});

const TEXT_EXT = new Set([
  'txt', 'md', 'markdown', 'rst', 'log', 'csv', 'tsv',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx',
  'json', 'jsonc', 'json5', 'css', 'scss', 'sass', 'less', 'html', 'htm', 'xml',
  'yml', 'yaml', 'toml', 'ini', 'conf', 'config', 'env', 'properties',
  'py', 'pyi', 'rb', 'go', 'rs', 'java', 'kt', 'kts', 'c', 'h', 'cc', 'cpp',
  'hpp', 'cs', 'php', 'swift', 'dart', 'lua', 'r', 'ex', 'exs',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd', 'sql', 'graphql', 'gql',
  'proto', 'dockerfile', 'makefile', 'gitignore', 'gitattributes', 'editorconfig',
  'lock', 'diff', 'patch', 'vue', 'svelte', 'astro',
]);

const TEXT_NAMES = new Set([
  'dockerfile', 'makefile', 'procfile', 'license', 'readme', 'changelog',
  '.gitignore', '.gitattributes', '.editorconfig', '.npmrc', '.nvmrc', '.yarnrc',
]);

const AGENT_IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

export function fileExtension(filePath) {
  const name = String(filePath || '').replace(/\\/g, '/').split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : name.toLowerCase();
}

export function fileTypeForPath(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/');
  const name = normalized.split('/').pop() || '';
  const extension = fileExtension(name);
  const mimeType = MIME_BY_EXT[extension] || 'application/octet-stream';
  let kind = 'binary';
  if (mimeType.startsWith('image/')) kind = 'image';
  else if (mimeType === 'application/pdf') kind = 'pdf';
  else if (mimeType.startsWith('audio/')) kind = 'audio';
  else if (mimeType.startsWith('video/')) kind = 'video';
  else if (TEXT_EXT.has(extension) || TEXT_NAMES.has(name.toLowerCase())) kind = 'text';
  return {
    name,
    extension,
    mimeType: kind === 'text' ? 'text/plain' : mimeType,
    kind,
    agentImage: AGENT_IMAGE_EXT.has(extension),
  };
}

export function fileIconForKind(kind) {
  if (kind === 'image') return 'i-lucide-image';
  if (kind === 'pdf') return 'i-lucide-file-text';
  if (kind === 'audio') return 'i-lucide-audio-lines';
  if (kind === 'video') return 'i-lucide-video';
  if (kind === 'text') return 'i-lucide-file-code-2';
  return 'i-lucide-file';
}

export function formatFileSize(size) {
  const bytes = Number(size || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}
