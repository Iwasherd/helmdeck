import { afterEach, expect, test, vi } from 'vitest';
import { queueProjectRequest } from '../composer/composer.js';
import { documentProjectFeatures } from './feature-documentation.js';

vi.mock('../composer/composer.js', () => ({ queueProjectRequest: vi.fn() }));

afterEach(() => vi.clearAllMocks());

test('queues documentation for the selected checkout', () => {
  documentProjectFeatures({ id: 'checkout-1', dir: '/worktrees/new feature' });

  expect(queueProjectRequest).toHaveBeenCalledOnce();
  expect(queueProjectRequest).toHaveBeenCalledWith('checkout-1', expect.stringContaining('Selected checkout: "/worktrees/new feature"'), {
    label: 'Document project features',
  });
  const [, prompt] = queueProjectRequest.mock.calls[0];
  expect(prompt).toContain('docs/features/README.md');
  expect(prompt).toContain('When subagents are available');
  expect(prompt).toContain('English');
});

test('does not queue documentation without a selected checkout', () => {
  documentProjectFeatures();
  documentProjectFeatures({ id: 'checkout-1' });

  expect(queueProjectRequest).not.toHaveBeenCalled();
});
