import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import AgentsMenu from './AgentsMenu.svelte';
import { agentsStore } from './model.svelte.js';

beforeEach(() => { agentsStore.list = []; agentsStore.activeId = null; });
afterEach(() => cleanup());

describe('AgentsMenu', () => {
  it('always shows the Default row, marked active when no agent selected', () => {
    const { container } = render(AgentsMenu);
    const rows = container.querySelectorAll('.agent-row');
    expect(rows[0].textContent).toContain('Default (Claude Code)');
    expect(rows[0].classList.contains('active')).toBe(true);
  });

  it('marks the active agent and shows the "active" tag', () => {
    agentsStore.list = [{ id: 'a1', name: 'Architect', desc: 'plans', body: '...' }];
    agentsStore.activeId = 'a1';
    const { container } = render(AgentsMenu);
    const rows = container.querySelectorAll('.agent-row');
    expect(rows[0].classList.contains('active')).toBe(false); // Default not active
    expect(rows[1].classList.contains('active')).toBe(true);
    expect(rows[1].querySelector('.agent-on').textContent).toBe('active');
  });

  it('Default row selects null; agent row selects its id; edit edits', async () => {
    agentsStore.list = [{ id: 'a1', name: 'A', desc: 'd', body: 'b' }];
    const onSelect = vi.fn(); const onEdit = vi.fn();
    const { container } = render(AgentsMenu, { props: { onSelect, onEdit } });
    const mains = container.querySelectorAll('.agent-main');
    await fireEvent.click(mains[0]);
    expect(onSelect).toHaveBeenCalledWith(null);
    await fireEvent.click(mains[1]);
    expect(onSelect).toHaveBeenCalledWith('a1');
    await fireEvent.click(container.querySelector('.prompt-edit'));
    expect(onEdit).toHaveBeenCalledWith(agentsStore.list[0]);
  });
});
