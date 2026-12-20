import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const deck = { prepareProjectQa: vi.fn(), readDir: vi.fn(), readFile: vi.fn(), onSessionEvent: vi.fn() };
  return { deck, addInfo: vi.fn(), queue: vi.fn(), session: { requestQueue: [] } };
});

vi.mock('../../shared/ipc/deck.js', () => ({ default: mocks.deck }));
vi.mock('../../entities/session/session.js', () => ({ sessionState: () => mocks.session }));
vi.mock('../chat/ledger.js', () => ({ addInfo: mocks.addInfo }));
vi.mock('../composer/composer.js', () => ({ queueProjectRequest: mocks.queue }));

const { startProjectQa } = await import('./project-qa.js');
const [event] = mocks.deck.onSessionEvent.mock.calls[0];

function check(id, kind) {
  return { id, kind, criterion: 'Save preferences', method: 'Run a check and capture the log', expected: 'Preferences persist' };
}

const featureDoc = 'docs/feature guides/preferences.md';
const plan = {
  ticket: 'TEST-1', version: 'abc123', environment: 'local', impact: 'Settings and shared preferences',
  featureDocs: [featureDoc],
  ui: { applicable: false, reason: 'CLI only' },
  crossService: { applicable: false, reason: 'Local preferences file' },
  checks: [check('F1', 'feature'), check('R1', 'regression')],
};

function completeTurn(projectId) {
  event(projectId, { type: 'result', subtype: 'success' });
}

function file(value) {
  return { content: JSON.stringify(value) };
}

beforeEach(() => {
  mocks.addInfo.mockReset();
  mocks.deck.readFile.mockReset().mockImplementation(async (path) => (
    path === `/project/test checkout/${featureDoc}` ? { content: '# Preferences\nChanges are written to the local configuration.' } : {}
  ));
  mocks.deck.readDir.mockReset().mockImplementation(async (path) => ({
    '/project/test checkout': [{ name: 'docs', isDir: true }],
    '/project/test checkout/docs': [{ name: 'feature guides', isDir: true }],
    '/project/test checkout/docs/feature guides': [{ name: 'preferences.md', isDir: false, size: 63 }],
  })[path] ?? []);
  mocks.deck.prepareProjectQa.mockResolvedValue({ base: '/project', profile: '/project/.deck/qa.sh', checkout: '/project/test checkout' });
  mocks.queue.mockReset().mockImplementation((_id, _prompt, options) => options.onStatus('delivered'));
});

test('waits for a saved plan, then checks the report against the original IDs', async () => {
  const projectId = 'missing-check';
  await startProjectQa(projectId);
  expect(mocks.queue).toHaveBeenCalledOnce();
  expect(mocks.queue.mock.calls[0][1]).toContain('This turn is for planning only.');
  mocks.deck.readFile.mockRejectedValueOnce(new Error('No file'));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.addInfo.mock.lastCall[1]).toContain('waiting for the saved test plan'));
  expect(mocks.queue).toHaveBeenCalledOnce();

  mocks.deck.readFile.mockResolvedValueOnce(file(plan));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.queue).toHaveBeenCalledTimes(2));
  expect(mocks.deck.readFile).toHaveBeenCalledWith(`/project/test checkout/${featureDoc}`);
  expect(mocks.queue.mock.lastCall[1]).toContain('Execute the saved QA plan');
  expect(mocks.queue.mock.lastCall[1]).toContain('facts learned from execution');

  mocks.deck.readFile.mockResolvedValueOnce(file({ results: [{ id: 'F1', status: 'passed', evidence: 'Test log' }] }));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.addInfo).toHaveBeenLastCalledWith(projectId, 'QA incomplete. Missing results for R1.'));
});

test.each([
  ['no references', [], 'The plan needs saved feature documentation'],
  ['a missing document', ['docs/missing.md'], 'Feature documentation is missing or unreadable'],
  ['an external path', ['../feature.md'], 'Feature documentation paths must point to durable files'],
])('does not run a plan with %s', async (subject, featureDocs, error) => {
  const projectId = `feature-doc-${subject}`;
  await startProjectQa(projectId);
  mocks.deck.readFile.mockResolvedValueOnce(file({ ...plan, featureDocs }));
  completeTurn(projectId);

  await vi.waitFor(() => expect(mocks.addInfo).toHaveBeenLastCalledWith(projectId, expect.stringContaining(error)));
  expect(mocks.queue).toHaveBeenCalledOnce();
  expect(mocks.deck.readFile).toHaveBeenCalledOnce();
});

test('does not read feature documents through symlinked directories', async () => {
  const projectId = 'symlink-feature-doc';
  await startProjectQa(projectId);
  mocks.deck.readDir.mockResolvedValueOnce([{ name: 'docs', isDir: false, isSymlink: true }]);
  mocks.deck.readFile.mockResolvedValueOnce(file(plan));
  completeTurn(projectId);

  await vi.waitFor(() => expect(mocks.addInfo).toHaveBeenLastCalledWith(projectId, expect.stringContaining('Feature documentation is missing or unreadable')));
  expect(mocks.queue).toHaveBeenCalledOnce();
  expect(mocks.deck.readFile).toHaveBeenCalledOnce();
});

test('requires an interaction check and accepts recommendations tied to observed UI checks', async () => {
  const projectId = 'ui-plan';
  const uiPlan = {
    ...plan,
    ui: { applicable: true, reason: 'Settings screen changed' },
    checks: [...plan.checks, check('U1', 'ui-layout'), check('U2', 'ui-text'), check('U3', 'ui-performance')],
  };
  await startProjectQa(projectId, { saveTests: true });
  mocks.deck.readFile.mockResolvedValueOnce(file(uiPlan));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.addInfo).toHaveBeenLastCalledWith(projectId, expect.stringContaining('interaction')));
  expect(mocks.queue).toHaveBeenCalledOnce();

  await startProjectQa(projectId, { saveTests: true });
  uiPlan.checks.push(check('U4', 'ui-interaction'));
  mocks.deck.readFile.mockResolvedValueOnce(file(uiPlan));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.queue).toHaveBeenCalledTimes(3));
  expect(mocks.queue.mock.lastCall[1]).toContain('Add or extend durable regression tests');
  mocks.deck.readFile.mockResolvedValueOnce(file({
    results: uiPlan.checks.map(({ id }) => ({ id, status: 'passed', evidence: `${id} test log` })),
    uiRecommendations: [{
      checkId: 'U4', observation: 'The save action requires scrolling past optional settings.',
      suggestion: 'Place Save near the main settings.', rationale: 'Keep the primary action visible during editing.',
    }],
  }));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.addInfo).toHaveBeenLastCalledWith(projectId, 'QA passed. 6 planned checks reported with evidence.', expect.objectContaining({ link: expect.stringMatching(/report\.json$/) })));
});

test('requires a full journey check for cross-service behavior', async () => {
  const projectId = 'cross-service';
  const journeyPlan = { ...plan, crossService: { applicable: true, reason: 'Sign-up and email confirmation' } };
  await startProjectQa(projectId);
  mocks.deck.readFile.mockResolvedValueOnce(file(journeyPlan));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.addInfo).toHaveBeenLastCalledWith(projectId, expect.stringContaining('end-to-end check')));
  expect(mocks.queue).toHaveBeenCalledOnce();

  await startProjectQa(projectId);
  mocks.deck.readFile.mockResolvedValueOnce(file({ ...journeyPlan, checks: [...plan.checks, check('E1', 'end-to-end')] }));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.queue).toHaveBeenCalledTimes(3));
  expect(mocks.queue.mock.lastCall[1]).toContain('every planned handoff with the same test identity or data');

  mocks.deck.readFile.mockResolvedValueOnce(file({ results: [
    { id: 'F1', status: 'passed', evidence: 'Sign-up form submitted' },
    { id: 'R1', status: 'passed', evidence: 'Regression log' },
    { id: 'E1', status: 'blocked', reason: 'Test inbox was unavailable' },
  ] }));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.addInfo).toHaveBeenLastCalledWith(projectId, expect.stringContaining('QA incomplete'), expect.objectContaining({ link: expect.stringMatching(/report\.json$/) })));
});

test('reports skipped regression as incomplete', async () => {
  const projectId = 'skipped-regression';
  await startProjectQa(projectId);
  mocks.deck.readFile.mockResolvedValueOnce(file(plan));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.queue).toHaveBeenCalledTimes(2));

  mocks.deck.readFile.mockResolvedValueOnce(file({ results: [
    { id: 'F1', status: 'passed', evidence: 'Test log' },
    { id: 'R1', status: 'skipped', reason: 'Test data unavailable' },
  ] }));
  completeTurn(projectId);
  await vi.waitFor(() => expect(mocks.addInfo).toHaveBeenLastCalledWith(projectId, 'QA incomplete. 1 checks skipped or blocked, 0 failed.', expect.objectContaining({ link: expect.stringMatching(/report\.json$/) })));
});
