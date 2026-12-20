import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import McpPanel from './McpPanel.svelte';
import { mcpStore } from './model.svelte.js';

beforeEach(() => { mcpStore.servers = []; });
afterEach(() => cleanup());

describe('McpPanel', () => {
  it('shows empty state when no servers', () => {
    const { container } = render(McpPanel);
    expect(container.querySelector('.mcp-empty')).toBeTruthy();
  });

  it('renders status dot + meta with error appended', () => {
    mcpStore.servers = [{ name: 'kb', status: 'failed', error: 'boom' }];
    const { container } = render(McpPanel);
    expect(container.querySelector('.mcp-dot.failed')).toBeTruthy();
    expect(container.querySelector('.mcp-name').textContent).toBe('kb');
    expect(container.querySelector('.mcp-meta').textContent).toBe('failed — boom');
  });

  it('maps known statuses to friendly labels', () => {
    mcpStore.servers = [{ name: 'x', status: 'needs-auth' }];
    const { container } = render(McpPanel);
    expect(container.querySelector('.mcp-meta').textContent).toBe('needs auth');
  });

  it('shows Authenticate for needs-auth and fires onAuth (guards the dead-button bug)', async () => {
    mcpStore.servers = [{ name: 'browser', status: 'needs-auth' }];
    const onAuth = vi.fn();
    const { container } = render(McpPanel, { props: { onAuth } });
    const btn = container.querySelector('.mcp-auth');
    expect(btn).toBeTruthy();
    await fireEvent.click(btn);
    expect(onAuth).toHaveBeenCalledWith('browser');
  });

  it('connected server shows Disable + Reconnect, no Authenticate', () => {
    mcpStore.servers = [{ name: 'kb', status: 'connected' }];
    const { container } = render(McpPanel);
    expect(container.querySelector('.mcp-auth')).toBeNull();
    const labels = [...container.querySelectorAll('.mcp-actions button')].map((b) => b.textContent.trim());
    expect(labels).toContain('Disable');
    expect(container.querySelector('.mcp-actions button[title="Reconnect"]')).toBeTruthy();
  });

  it('disabled server shows only Enable and fires onToggle(name,true)', async () => {
    mcpStore.servers = [{ name: 'kb', status: 'disabled' }];
    const onToggle = vi.fn();
    const { container } = render(McpPanel, { props: { onToggle } });
    const btns = [...container.querySelectorAll('.mcp-actions button')];
    expect(btns.length).toBe(1);
    expect(btns[0].textContent.trim()).toBe('Enable');
    await fireEvent.click(btns[0]);
    expect(onToggle).toHaveBeenCalledWith('kb', true);
  });
});
