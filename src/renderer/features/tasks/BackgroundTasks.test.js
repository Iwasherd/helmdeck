import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import BackgroundTasks from './BackgroundTasks.svelte';
import { tasksStore } from './model.svelte.js';

beforeEach(() => { tasksStore.list = []; });
afterEach(() => cleanup());

describe('BackgroundTasks', () => {
  it('shows empty state', () => {
    const { container } = render(BackgroundTasks);
    expect(container.querySelector('.task-empty')).toBeTruthy();
  });

  it('renders a row per task with title and meta', () => {
    tasksStore.list = [{ id: 'a', type: 'bash', status: 'running', command: 'npm test' }];
    const { container } = render(BackgroundTasks);
    expect(container.querySelector('.task-title').textContent).toBe('npm test');
    expect(container.querySelector('.task-meta').textContent).toContain('running');
  });

  it('cancels an active task via onStop', async () => {
    tasksStore.list = [{ id: 'a', type: 'bash', status: 'running', command: 'sleep 99' }];
    const onStop = vi.fn();
    const { container } = render(BackgroundTasks, { props: { onStop } });
    await fireEvent.click(container.querySelector('.task-stop'));
    expect(onStop).toHaveBeenCalledWith('a');
  });

  it('expands a task and loads output from outputFile', async () => {
    tasksStore.list = [{ id: 'a', type: 'bash', status: 'completed', command: 'echo hi', outputFile: '/out.txt' }];
    const loadOutput = vi.fn().mockResolvedValue('hello world');
    const { container } = render(BackgroundTasks, { props: { loadOutput } });
    await fireEvent.click(container.querySelector('.task-row'));
    expect(loadOutput).toHaveBeenCalledWith('/out.txt');
    // wait for the output to appear
    await vi.waitFor(() => {
      expect(container.querySelector('.task-output')?.textContent).toBe('hello world');
    });
  });

  it('does not show a stop button for finished tasks', () => {
    tasksStore.list = [{ id: 'a', type: 'bash', status: 'completed', command: 'x' }];
    const { container } = render(BackgroundTasks);
    expect(container.querySelector('.task-stop')).toBeNull();
  });
});
