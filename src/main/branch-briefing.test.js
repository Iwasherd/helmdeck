import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  briefingCodeEvidence, briefingCodeExcerpts, briefingCodeSlideSvg, briefingCodeWalkthroughSlideSvg, briefingDetailSlideSvg, briefingDiagramSlideSvg,
  briefingKey, briefingLanguage, briefingPaths, briefingSessionContext, briefingSlideSvg, briefingSlides, briefingUserChangeSlideSvg, briefingOutputFieldsSlideSvg, buildBriefingPrompt,
  openBriefingVideo, parseBriefingOutput, readBriefing, saveBriefing, stageBriefingVideo, synthesizeBriefingSlides,
} from './branch-briefing.js';

const snapshot = {
  fingerprint: 'a'.repeat(64),
  paths: ['src/order.ts', 'test/order.spec.ts'],
  target: { branch: 'AIR-1', base: 'main', title: 'Retry orders' },
};
const raw = {
  title: 'Order retry',
  summary: 'Retries transient failures.',
  chapters: [
    { title: 'Why', summary: 'Orders could fail.', detail: 'The previous request path returned a transient failure without retrying it.', bullets: ['Previously no retry.'], refs: ['src/order.ts'] },
    { title: 'Runtime flow', summary: 'One retry occurs.', detail: 'The request now retries once and then preserves the original error behavior.', bullets: ['Call retry once.'], refs: ['src/order.ts', '../../.env'] },
    { title: 'Verification', summary: 'A test covers it.', detail: 'The changed test checks the retry branch; no test execution is asserted.', bullets: ['The spec checks retry.'], refs: ['test/order.spec.ts'] },
  ],
  diagrams: [{ title: 'Request path', purpose: 'A transient request moves through a bounded retry.', steps: [
    { label: 'Request', detail: 'Call the order service.', refs: ['src/order.ts'] },
    { label: 'Retry', detail: 'Retry once on a transient result.', refs: ['src/order.ts'] },
    { label: 'Assert', detail: 'Test the retry path.', refs: ['test/order.spec.ts'] },
  ] }],
  codeWalkthroughs: [
    { path: 'src/order.ts', focus: 'retryOrder()', explanation: 'Adds a bounded retry.', impact: 'Transient failures can recover.' },
    { path: 'test/order.spec.ts', focus: 'expect(retry)', explanation: 'Checks the retry path.', impact: 'A regression is covered in the spec.' },
  ],
  openQuestions: ['What about timeouts?'],
};

let temp;
afterEach(async () => { if (temp) await rm(temp, { recursive: true, force: true }); temp = null; });

describe('branch briefing', () => {
  it('keys persisted output by checkout, diff, engine, and model', () => {
    const project = { dir: '/repo/worktree', engine: 'codex', codexModel: 'gpt-a' };
    const first = briefingPaths('/data', project, snapshot);
    expect(first.report).not.toBe(briefingPaths('/data', { ...project, codexModel: 'gpt-b' }, snapshot).report);
    expect(first.report).not.toBe(briefingPaths('/data', { ...project, engine: 'claude', model: 'sonnet' }, snapshot).report);
    expect(first.report).not.toBe(briefingPaths('/data', { ...project, dir: '/repo/other' }, snapshot).report);
    expect(first.report).not.toBe(briefingPaths('/data', project, { ...snapshot, fingerprint: 'b'.repeat(64) }).report);
    expect(first.report).not.toBe(briefingPaths('/data', project, snapshot, 'ru').report);
    expect(briefingPaths('/data', project, snapshot, 'ru').report).not.toBe(briefingPaths('/data', project, snapshot, 'uk').report);
    expect(first.report).not.toBe(briefingPaths('/data', project, snapshot, 'en', 'user-journey').report);
    expect(briefingPaths('/data', project, snapshot, 'invalid').report).toBe(first.report);
    expect(briefingKey(project, snapshot)).toMatchObject({ engine: 'codex', model: 'gpt-a' });
    expect(briefingLanguage('uk')).toBe('uk');
    expect(briefingLanguage('invalid')).toBe('en');
  });

  it('keeps the technical briefing while producing a source-backed user journey', async () => {
    const prompt = buildBriefingPrompt(snapshot, { overview: 'The user receives an XLSX.' }, [], 'ru', {}, 'user-journey');
    expect(prompt).toContain('in Russian');
    expect(prompt).toContain('before and after');
    expect(prompt).toContain('PDF versus Excel');
    const userRaw = { ...raw, diagrams: [], codeWalkthroughs: [], userChanges: [{
      action: 'Нажать Скачать', before: 'Скачивался PDF.', after: 'Скачивается Excel.', result: 'Таблица с деталями заказа.',
      fields: ['Номер заказа', 'Дата'], refs: ['src/order.ts', '../../.env'],
    }] };
    const report = parseBriefingOutput(JSON.stringify(userRaw), snapshot.paths, 'user-journey');
    expect(report.userChanges[0].refs).toEqual(['src/order.ts']);
    expect(report.codeWalkthroughs).toEqual([]);
    expect(() => parseBriefingOutput(JSON.stringify({ ...userRaw, userChanges: [] }), snapshot.paths, 'user-journey')).toThrow('source-backed before-and-after');
    expect(() => parseBriefingOutput(JSON.stringify({ ...userRaw, userChanges: [{ ...userRaw.userChanges[0], refs: ['../../.env'] }] }), snapshot.paths, 'user-journey')).toThrow('source-backed before-and-after');
    const slides = briefingSlides(report, {}, 'ru');
    expect(slides[0].svg).toContain('Скачивался PDF');
    expect(slides[0].svg).toContain('Скачивается Excel');
    expect(slides[1].svg).toContain('Номер заказа');
    expect(slides[0].narration).toContain('Скачивается Excel');
    expect(briefingUserChangeSlideSvg(report, report.userChanges[0], 'ru')).toContain('РАНЬШЕ');
    expect(briefingOutputFieldsSlideSvg(report, report.userChanges[0], 'ru')).toContain('ПОЛЯ РЕЗУЛЬТАТА');
    const manyFields = parseBriefingOutput(JSON.stringify({ ...userRaw, userChanges: [{ ...userRaw.userChanges[0], fields: Array.from({ length: 9 }, (_, i) => `Поле ${i + 1}`) }] }), snapshot.paths, 'user-journey');
    const fieldSlides = briefingSlides(manyFields, {}, 'ru').filter((slide) => slide.svg.includes('ПОЛЯ РЕЗУЛЬТАТА'));
    expect(fieldSlides).toHaveLength(2);
    expect(fieldSlides[1].svg).toContain('Поле 9');
    const { default: sharp } = await import('sharp');
    expect((await sharp(Buffer.from(slides[0].svg)).png().toBuffer()).length).toBeGreaterThan(5000);
  });

  it('asks for an evidence-grounded walkthrough and filters unrecognized file references', () => {
    const prompt = buildBriefingPrompt(snapshot, { overview: 'Implemented one retry.' });
    expect(prompt).toContain('selected branch or merge request');
    expect(prompt).toContain('AIR-1');
    expect(prompt).toContain('Do not expose credentials');
    expect(prompt).toContain('flow diagrams');
    expect(prompt).toContain('focused code walkthroughs');
    expect(buildBriefingPrompt(snapshot, {}, [], 'ru')).toContain('in Russian');
    expect(buildBriefingPrompt(snapshot, {}, [], 'uk')).toContain('in Ukrainian');
    expect(buildBriefingPrompt(snapshot, {}, [], 'en')).toContain('in English');
    const briefing = parseBriefingOutput(`\`\`\`json\n${JSON.stringify(raw)}\n\`\`\``, snapshot.paths);
    expect(briefing.chapters[1].refs).toEqual(['src/order.ts']);
    expect(briefing.version).toBe(2);
    expect(briefing.diagrams[0].steps).toHaveLength(3);
    expect(briefing.codeWalkthroughs).toHaveLength(2);
    expect(() => parseBriefingOutput(JSON.stringify({ ...raw, chapters: raw.chapters.slice(0, 2) }), snapshot.paths)).toThrow('at least three chapters');
    expect(() => parseBriefingOutput(JSON.stringify({ ...raw, chapters: raw.chapters.map((chapter) => ({ ...chapter, refs: ['missing.ts'] })) }), snapshot.paths)).toThrow('reference changed files');
    expect(() => parseBriefingOutput(JSON.stringify({ ...raw, diagrams: [] }), [...snapshot.paths, 'src/workflow.ts'])).toThrow('flow diagrams');
    expect(() => parseBriefingOutput(JSON.stringify({ ...raw, codeWalkthroughs: [] }), snapshot.paths)).toThrow('changed-code walkthroughs');
    const broadPaths = [...snapshot.paths, 'src/a.ts', 'src/b.ts', 'src/c.ts'];
    expect(() => parseBriefingOutput(JSON.stringify(raw), broadPaths)).toThrow('flow diagrams');
  });

  it('uses only recent conversation bubbles as unverified intent and omits secret-like text', () => {
    const notes = briefingSessionContext([
      { kind: 'bubble', cls: 'user', text: 'Keep retries bounded.' },
      { kind: 'tool', resultText: 'irrelevant tool output' },
      { kind: 'bubble', cls: 'assistant', text: 'Authorization: Bearer hidden' },
    ]);
    expect(notes).toEqual([{ role: 'user', text: 'Keep retries bounded.' }]);
    expect(buildBriefingPrompt(snapshot, { overview: 'Retry' }, notes)).toContain('Keep retries bounded.');
  });

  it('escapes model text in video slides', () => {
    const briefing = parseBriefingOutput(JSON.stringify(raw), snapshot.paths);
    briefing.chapters[0].title = '<script>alert(1)</script>';
    const svg = briefingSlideSvg(briefing, briefing.chapters[0], 0);
    expect(svg).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(svg).not.toContain('<script>alert(1)</script>');
    expect(briefingSlideSvg(briefing, { ...briefing.chapters[0], refs: [] }, 0, 'uk')).toContain('Огляд гілки');
    expect(briefingDetailSlideSvg(briefing, briefing.chapters[0], 0)).toContain('previous request path');
    expect(briefingDiagramSlideSvg(briefing, briefing.diagrams[0])).toContain('transient request');
  });

  it('shows actual changed code while withholding secret-like lines and files', () => {
    const excerpts = briefingCodeExcerpts({ diffs: {
      'src/order.ts': [
        { t: 'add', c: 'retryOrder();' },
        { t: 'add', c: 'const apiKey = "do-not-render";' },
      ],
      '.env.local': [{ t: 'add', c: 'PASSWORD=private' }],
    } }, ['src/order.ts', '.env.local']);
    expect(excerpts).toEqual({ 'src/order.ts': [{ mark: '+', text: 'retryOrder();' }] });
    const svg = briefingCodeSlideSvg(raw, 'src/order.ts', excerpts['src/order.ts']);
    expect(svg).toContain('+ retryOrder();');
    expect(svg).not.toContain('do-not-render');
    expect(briefingCodeSlideSvg(raw, 'src/order.ts', excerpts['src/order.ts'], 'ru')).toContain('Фрагмент кода');
    const evidence = briefingCodeEvidence({ diffs: {
      'src/order.ts': [{ t: 'del', c: 'return order();' }, { t: 'add', c: 'return retryOrder();' }, { t: 'add', c: 'const token = "private";' }],
    } }, [raw.codeWalkthroughs[0]]);
    expect(evidence[0].lines).toEqual([{ mark: '-', text: 'return order();' }, { mark: '+', text: 'return retryOrder();' }]);
    expect(evidence[0].evidenceMissing).toBe(false);
    expect(briefingCodeWalkthroughSlideSvg(raw, evidence[0], 'ru')).toContain('return retryOrder();');
    expect(briefingCodeWalkthroughSlideSvg(raw, evidence[0], 'ru')).not.toContain('private');
    const longLine = `${'x'.repeat(100)}retryOrder()`;
    const focused = briefingCodeEvidence({ diffs: { 'src/order.ts': [{ t: 'add', c: longLine }] } }, [raw.codeWalkthroughs[0]]);
    expect(focused[0].evidenceMissing).toBe(false);
    expect(briefingCodeWalkthroughSlideSvg(raw, focused[0])).toContain('retryOrder()');
  });

  it('rasterizes flow and focused-code slides', async () => {
    const { default: sharp } = await import('sharp');
    const briefing = parseBriefingOutput(JSON.stringify(raw), snapshot.paths);
    const evidence = { ...briefing.codeWalkthroughs[0], lines: [{ mark: '+', text: 'return retryOrder();' }] };
    for (const svg of [briefingDiagramSlideSvg(briefing, briefing.diagrams[0]), briefingCodeWalkthroughSlideSvg(briefing, evidence)]) {
      const png = await sharp(Buffer.from(svg)).png().toBuffer();
      expect(png.length).toBeGreaterThan(5000);
    }
  });

  it('includes every deep-detail page, flow, and focused code example in the video plan', () => {
    const briefing = parseBriefingOutput(JSON.stringify(raw), snapshot.paths);
    briefing.chapters[0].detail = 'Long detail about the request path. '.repeat(34);
    briefing.codeWalkthroughs = briefing.codeWalkthroughs.map((item) => ({ ...item, lines: [{ mark: '+', text: item.focus }] }));
    const slides = briefingSlides(briefing, {}, 'en');
    expect(slides).toHaveLength(10);
    expect(slides.some((slide) => slide.svg.includes('How it works 1/2'))).toBe(true);
    expect(slides.some((slide) => slide.svg.includes('How it works 2/2'))).toBe(true);
    expect(slides.some((slide) => slide.svg.includes('Request path'))).toBe(true);
    expect(slides.some((slide) => slide.svg.includes('retryOrder()'))).toBe(true);
    expect(slides.every((slide) => typeof slide.narration === 'string' && slide.narration.length > 0)).toBe(true);
    expect(slides.find((slide) => slide.svg.includes('retryOrder()'))?.narration).toContain('Adds a bounded retry');
  });

  it('does not silently render a video without an installed local voice', async () => {
    temp = await mkdtemp(join(tmpdir(), 'deck-briefing-voice-'));
    await expect(synthesizeBriefingSlides([{ narration: 'Hello.' }], temp, 'en', temp)).rejects.toThrow('Local briefing voice is not installed');
  });

  it('saves and loads a report without requiring the video to be present', async () => {
    temp = await mkdtemp(join(tmpdir(), 'deck-briefing-test-'));
    const paths = briefingPaths(temp, { dir: '/repo/worktree', engine: 'codex' }, snapshot);
    expect(await readBriefing(paths)).toBeNull();
    await saveBriefing(paths, { briefing: parseBriefingOutput(JSON.stringify(raw), snapshot.paths), engine: 'codex' });
    expect((await readBriefing(paths)).briefing.title).toBe('Order retry');
    await saveBriefing(paths, { briefing: { version: 1, title: 'Older report', chapters: raw.chapters }, engine: 'codex' });
    expect((await readBriefing(paths)).briefing.title).toBe('Older report');
  });

  it('stages a private MP4 outside hidden app data for sandboxed players', async () => {
    temp = await mkdtemp(join(tmpdir(), 'deck-briefing-stage-'));
    const root = join(temp, 'data', 'branch-briefings', 'project');
    const source = join(root, 'review-ru.mp4');
    const outside = join(temp, 'outside.mp4');
    const destinationDir = join(temp, 'Videos', 'Helmdeck Briefings');
    await mkdir(root, { recursive: true });
    await writeFile(source, 'video', { mode: 0o600 });
    await writeFile(outside, 'outside');
    const destination = await stageBriefingVideo(join(temp, 'data'), source, destinationDir);
    expect(destination).toBe(join(destinationDir, 'review-ru.mp4'));
    expect(await readFile(destination, 'utf8')).toBe('video');
    expect((await stat(destination)).mode & 0o777).toBe(0o600);
    await expect(stageBriefingVideo(join(temp, 'data'), outside, destinationDir)).rejects.toThrow('Invalid briefing video path');
    const link = join(root, 'linked.mp4');
    await symlink(outside, link);
    await expect(stageBriefingVideo(join(temp, 'data'), link, destinationDir)).rejects.toThrow('Invalid briefing video path');
  });

  it('acknowledges Linux video launch without waiting for the player to exit', async () => {
    const child = new EventEmitter();
    let unreferenced = false;
    child.unref = () => { unreferenced = true; };
    const opened = openBriefingVideo('/tmp/briefing.mp4', {
      platform: 'linux',
      spawnProcess: (command, args, options) => {
        expect(command).toBe('xdg-open');
        expect(args).toEqual(['/tmp/briefing.mp4']);
        expect(options).toMatchObject({ detached: true, stdio: 'ignore' });
        return child;
      },
    });
    child.emit('spawn');
    await expect(opened).resolves.toEqual({ ok: true });
    expect(unreferenced).toBe(true);
  });

  it('reports Linux player launch errors and preserves the native opener elsewhere', async () => {
    const child = new EventEmitter();
    child.unref = () => {};
    const opened = openBriefingVideo('/tmp/briefing.mp4', { platform: 'linux', spawnProcess: () => child });
    child.emit('error', new Error('xdg-open unavailable'));
    await expect(opened).resolves.toEqual({ error: 'Could not open briefing video: xdg-open unavailable' });
    await expect(openBriefingVideo('/tmp/briefing.mp4', { platform: 'darwin', openPath: async () => '' })).resolves.toEqual({ ok: true });
  });
});
