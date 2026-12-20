import { describe, it, expect, vi } from 'vitest';
import { registerHeaderActions, runHeaderAction } from './header-actions.js';

describe('header actions', () => {
  it('dispatches the latest registered action without DOM wiring', () => {
    const oldAction = vi.fn();
    const newAction = vi.fn();

    registerHeaderActions({ commands: oldAction });
    registerHeaderActions({ commands: newAction });
    runHeaderAction('commands');

    expect(oldAction).not.toHaveBeenCalled();
    expect(newAction).toHaveBeenCalledTimes(1);
  });

  it('ignores missing actions', () => {
    registerHeaderActions({});

    expect(() => runHeaderAction('missing')).not.toThrow();
  });
});
