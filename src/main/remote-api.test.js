import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  appendStoredFilesToPrompt,
  parseRemoteGitStatus,
  prepareRemoteAttachments,
  REMOTE_FILE_CHUNK_BYTES,
  REMOTE_MAX_FILE_BYTES,
  remoteCreateGitWorktree,
  remoteCreateProjectDirectory,
  remoteListDirectories,
  reduceRemoteAgentState,
  remoteListDirectory,
  remotePathInProject,
  remoteReadFile,
  remoteReadFileChunk,
  remoteStoreUploadChunk,
  remoteWorktreeOptions,
  remoteWorktreeProvisionPrompt,
} from './remote-api.js';
import { chunkRelayMessage } from './remote-relay-client.js';
import { encryptJson, randomSecret } from '../shared/remote-crypto.js';

describe('remote API helpers', () => {
  it('lists project-relative files and respects exclusions', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-'));
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, 'README.md'), '# Helmdeck');
    writeFileSync(join(root, 'src', 'app.js'), 'ok');

    expect(remoteListDirectory(root, '', ['src'])).toEqual([
      expect.objectContaining({ name: 'README.md', path: 'README.md', isDir: false }),
    ]);
    expect(remoteReadFile(root, 'README.md')).toEqual({ content: '# Helmdeck', size: 10 });
    expect(() => remotePathInProject(root, '../secret')).toThrow('Path escapes project root');
  });

  it('returns supported images as base64 previews', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-image-'));
    const image = Buffer.from('89504e470d0a1a0a00000000', 'hex');
    writeFileSync(join(root, 'icon.png'), image);

    expect(remoteReadFile(root, 'icon.png')).toEqual({
      contentBase64: image.toString('base64'),
      mediaType: 'image/png',
      size: image.length,
    });
  });

  it('returns PDFs as exact binary data, not lossy UTF-8 text', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-pdf-'));
    try {
      const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0, 255, 128]), Buffer.from('\n%%EOF')]);
      writeFileSync(join(root, 'Report.PDF'), pdf);
      const result = remoteReadFile(root, 'Report.PDF');
      expect(result).toEqual({ contentBase64: pdf.toString('base64'), mediaType: 'application/pdf', size: pdf.length });
      expect(Buffer.from(result.contentBase64, 'base64')).toEqual(pdf);
      writeFileSync(join(root, 'large.pdf'), Buffer.alloc(REMOTE_MAX_FILE_BYTES + 1));
      expect(remoteReadFile(root, 'large.pdf')).toEqual({ tooLarge: true, size: REMOTE_MAX_FILE_BYTES + 1 });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('does not read a linked file outside the selected project', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-preview-scope-'));
    try {
      mkdirSync(join(root, 'project'));
      writeFileSync(join(root, 'outside.pdf'), '%PDF-1.7');
      symlinkSync(join(root, 'outside.pdf'), join(root, 'project', 'escape.pdf'));
      expect(() => remoteReadFile(join(root, 'project'), 'escape.pdf')).toThrow('Path escapes project root');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('marks HTML pages as text/html and keeps their source text', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-html-'));
    try {
      const page = '<!doctype html><title>Report</title><p>Hello</p>';
      writeFileSync(join(root, 'report.HTML'), page);
      writeFileSync(join(root, 'notes.md'), '# Notes');
      expect(remoteReadFile(root, 'report.HTML')).toEqual({ content: page, mediaType: 'text/html', size: Buffer.byteLength(page) });
      expect(remoteReadFile(root, 'notes.md')).toEqual({ content: '# Notes', size: 7 });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('sends a file of any size in parts that rebuild the exact bytes', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-chunks-'));
    try {
      const video = randomBytes(REMOTE_FILE_CHUNK_BYTES * 2 + 123);
      writeFileSync(join(root, 'clip.mp4'), video);
      const parts = [];
      let offset = 0;
      let part;
      do {
        part = remoteReadFileChunk(root, 'clip.mp4', offset);
        expect(part).toMatchObject({ path: 'clip.mp4', size: video.length });
        const bytes = Buffer.from(part.data, 'base64');
        parts.push(bytes);
        offset += bytes.length;
      } while (offset < part.size);
      expect(parts).toHaveLength(3);
      expect(Buffer.concat(parts).equals(video)).toBe(true);

      // A part must fit one relay frame, or slow links lose their heartbeat.
      const cipher = encryptJson(randomSecret(32), 'session:test', { id: 'r1', result: remoteReadFileChunk(root, 'clip.mp4', 0) });
      expect(chunkRelayMessage({ type: 'desktop:rpc-result', cipher }, { chunkType: 'desktop:chunk' })).toHaveLength(1);

      writeFileSync(join(root, 'empty.mp4'), '');
      expect(remoteReadFileChunk(root, 'empty.mp4', 0)).toMatchObject({ size: 0, data: '' });
      for (const bad of [-1, 1.5, video.length + 1, '0']) {
        expect(() => remoteReadFileChunk(root, 'clip.mp4', bad)).toThrow('Invalid file offset');
      }
      mkdirSync(join(root, 'project'));
      symlinkSync(join(root, 'clip.mp4'), join(root, 'project', 'escape.mp4'));
      expect(() => remoteReadFileChunk(join(root, 'project'), 'escape.mp4', 0)).toThrow('Path escapes project root');
      expect(() => remoteReadFileChunk(join(root, 'project'), '../clip.mp4', 0)).toThrow('Path escapes project root');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('finds a file that an agent linked without its folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-find-'));
    try {
      mkdirSync(join(root, 'output', 'results'), { recursive: true });
      mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
      mkdirSync(join(root, 'private'));
      writeFileSync(join(root, 'output', 'results', 'clip.mp4'), 'movie');
      writeFileSync(join(root, 'node_modules', 'pkg', 'clip.mp4'), 'dependency');
      writeFileSync(join(root, 'private', 'hidden.txt'), 'excluded');
      expect(remoteReadFileChunk(root, 'clip.mp4', 0).path).toBe('output/results/clip.mp4');
      expect(remoteReadFileChunk(root, 'results/clip.mp4', 0).path).toBe('output/results/clip.mp4');
      expect(() => remoteReadFile(root, 'lip.mp4')).toThrow('File not found in the project: lip.mp4');
      expect(() => remoteReadFile(root, 'hidden.txt', ['private'])).toThrow('File not found in the project');
      // An exact path always wins; two candidates are never guessed.
      writeFileSync(join(root, 'output', 'clip.mp4'), 'second');
      expect(() => remoteReadFileChunk(root, 'clip.mp4', 0)).toThrow('Several project files match clip.mp4');
      expect(remoteReadFileChunk(root, 'output/clip.mp4', 0).path).toBe('output/clip.mp4');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('tells large text apart from large binary data', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-large-'));
    try {
      const size = REMOTE_MAX_FILE_BYTES + 1;
      writeFileSync(join(root, 'server.log'), Buffer.alloc(size, 'a'));
      writeFileSync(join(root, 'model.bin'), Buffer.alloc(size));
      expect(remoteReadFile(root, 'server.log')).toEqual({ tooLarge: true, size });
      expect(remoteReadFile(root, 'model.bin')).toEqual({ binary: true, size });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('returns MP4, MOV, and M4V movies as exact bytes within the preview limit', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-video-'));
    try {
      const video = Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypisom'), 0, 255, 128]);
      for (const [name, mediaType] of [
        ['snatch_front_nude_phone.mp4', 'video/mp4'],
        ['Movie.MOV', 'video/quicktime'],
        ['clip.m4v', 'video/x-m4v'],
      ]) {
        writeFileSync(join(root, name), video);
        const result = remoteReadFile(root, name);
        expect(result).toEqual({ contentBase64: video.toString('base64'), mediaType, size: video.length });
        expect(Buffer.from(result.contentBase64, 'base64')).toEqual(video);
      }
      writeFileSync(join(root, 'large.mp4'), Buffer.alloc(REMOTE_MAX_FILE_BYTES + 1));
      expect(remoteReadFile(root, 'large.mp4')).toEqual({ tooLarge: true, size: REMOTE_MAX_FILE_BYTES + 1 });
      writeFileSync(join(root, 'empty.mp4'), Buffer.alloc(0));
      expect(remoteReadFile(root, 'empty.mp4')).toEqual({ contentBase64: '', mediaType: 'video/mp4', size: 0 });
      writeFileSync(join(root, 'unknown.bin'), video);
      expect(remoteReadFile(root, 'unknown.bin')).toEqual({ binary: true, size: video.length });
      mkdirSync(join(root, 'project'));
      symlinkSync(join(root, 'Movie.MOV'), join(root, 'project', 'escape.mov'));
      expect(() => remoteReadFile(join(root, 'project'), 'escape.mov')).toThrow('Path escapes project root');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('browses nested home directories without escaping the home folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-home-'));
    const projects = join(root, 'Projects');
    const nested = join(projects, 'nested');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(root, 'note.txt'), 'not a directory');
    try {
      const realRoot = realpathSync(root);
      const realProjects = join(realRoot, 'Projects');
      const realNested = join(realProjects, 'nested');
      expect(remoteListDirectories('', root)).toMatchObject({
        homePath: realRoot,
        path: realRoot,
        parentPath: null,
        entries: [{ name: 'Projects', path: realProjects }],
      });
      expect(remoteListDirectories(projects, root)).toMatchObject({
        path: realProjects,
        parentPath: realRoot,
        entries: [{ name: 'nested', path: realNested }],
      });
      expect(() => remoteListDirectories(dirname(root), root)).toThrow(
        'outside the home folder',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('parses changed and renamed files', () => {
    expect(parseRemoteGitStatus(' M src/a.js\nR  old.js -> new.js\n?? note.md\n')).toEqual([
      { status: 'M', path: 'src/a.js' },
      { status: 'R', path: 'new.js', oldPath: 'old.js' },
      { status: '??', path: 'note.md' },
    ]);
  });

  it('stores non-image attachments and keeps images in memory', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-'));
    const result = prepareRemoteAttachments(root, [
      { name: 'photo.jpg', mediaType: 'image/jpeg', data: Buffer.from('image').toString('base64') },
      { name: 'notes.txt', mediaType: 'text/plain', data: Buffer.from('hello').toString('base64') },
    ], 'message-1');

    expect(result.imageBlocks).toHaveLength(1);
    expect(result.storedFiles).toEqual([
      expect.objectContaining({ name: 'notes.txt', path: '.deck/remote-uploads/message-1/notes.txt' }),
    ]);
    expect(readFileSync(join(root, result.storedFiles[0].path), 'utf8')).toBe('hello');
    expect(appendStoredFilesToPrompt('Review this', result.storedFiles)).toContain(result.storedFiles[0].path);
  });

  it('stores a large attachment in parts and gives the agent its path', () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-upload-'));
    try {
      const movie = randomBytes(2500);
      const send = (offset, end) => remoteStoreUploadChunk(root, {
        clientMessageId: 'message-2', name: 'clip.mp4', offset, data: movie.subarray(offset, end).toString('base64'),
      });
      const row = { name: 'clip.mp4', mediaType: 'video/mp4', size: movie.length, uploaded: true };
      const resume = { clientMessageId: 'message-2', name: 'clip.mp4', offset: 0, data: '' };

      expect(remoteStoreUploadChunk(root, resume)).toEqual({ received: 0 });
      expect(() => prepareRemoteAttachments(root, [row], 'message-2')).toThrow('did not finish uploading');
      expect(send(0, 1000)).toEqual({ received: 1000 });
      expect(send(0, 1000)).toEqual({ received: 1000 }); // The phone repeats a part when the reply is lost.
      expect(remoteStoreUploadChunk(root, resume)).toEqual({ received: 1000 });
      expect(() => send(2000, 2500)).toThrow('Invalid upload offset');
      send(1000, 2000);
      expect(() => prepareRemoteAttachments(root, [row], 'message-2')).toThrow('did not finish uploading');
      expect(send(2000, 2500)).toEqual({ received: 2500 });

      const { storedFiles, imageBlocks } = prepareRemoteAttachments(root, [row], 'message-2');
      expect(imageBlocks).toEqual([]);
      expect(storedFiles).toEqual([
        { name: 'clip.mp4', path: '.deck/remote-uploads/message-2/clip.mp4', mediaType: 'video/mp4', size: 2500 },
      ]);
      expect(readFileSync(join(root, storedFiles[0].path)).equals(movie)).toBe(true);
      // Another message never sees this file, and a name cannot leave the upload folder.
      expect(() => prepareRemoteAttachments(root, [row], 'message-3')).toThrow('did not finish uploading');
      remoteStoreUploadChunk(root, { clientMessageId: '../../up', name: '../../../escape.txt', offset: 0, data: 'aGk=' });
      expect(readFileSync(join(root, '.deck/remote-uploads/-up/escape.txt'), 'utf8')).toBe('hi');
      expect(() => remoteStoreUploadChunk(root, { name: 'a', offset: 0 })).toThrow('no message id');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('tracks connected and busy agent state from events', () => {
    const started = reduceRemoteAgentState({}, { type: 'deck:remote-user' });
    expect(started).toMatchObject({ connected: true, busy: true, status: 'queued' });
    const done = reduceRemoteAgentState(started, { type: 'result', subtype: 'success' });
    expect(done).toMatchObject({ connected: true, busy: false, status: 'idle' });
  });

  it('creates a git project and a linked worktree with mobile-safe defaults', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deck-remote-projects-'));
    try {
      const created = await remoteCreateProjectDirectory({ name: 'Mobile Project' }, root);
      expect(created.dir).toBe(join(root, 'Mobile-Project'));
      execFileSync('git', ['-C', created.dir, 'config', 'user.email', 'deck@example.test']);
      execFileSync('git', ['-C', created.dir, 'config', 'user.name', 'Helmdeck Test']);
      writeFileSync(join(created.dir, 'README.md'), '# Mobile');
      execFileSync('git', ['-C', created.dir, 'add', 'README.md']);
      execFileSync('git', ['-C', created.dir, 'commit', '-m', 'initial']);

      const options = await remoteWorktreeOptions(created.dir);
      expect(options).toMatchObject({ currentBranch: 'main', branches: ['main'] });
      const worktree = await remoteCreateGitWorktree({
        sourceDir: created.dir,
        baseDir: join(root, 'worktrees'),
        branch: 'feature/from-phone',
        base: 'main',
      });
      expect(readFileSync(join(worktree.path, 'README.md'), 'utf8')).toBe('# Mobile');
      expect(worktree.path).toContain('feature-from-phone');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('builds the baseline provisioning prompt for phone-created worktrees', () => {
    const prompt = remoteWorktreeProvisionPrompt(
      { dir: '/tmp/repo-wt' },
      { config: null },
      { label: 'deck.worktree=1', composeProject: 'deck_wt_1', statePath: '/tmp/state.json' },
      { dir: '/tmp/repo' },
    );
    expect(prompt).toContain('copy every .env* file from the parent checkout');
    expect(prompt).toContain('Pick free TCP ports');
    expect(prompt).toContain('deck.worktree=1');
  });
});
