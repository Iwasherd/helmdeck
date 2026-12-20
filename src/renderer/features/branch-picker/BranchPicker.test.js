import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import BranchPicker from './BranchPicker.svelte';
import { branchPickerStore as st } from './model.svelte.js';
import { resolvePick } from './branch-picker.js';

beforeEach(() => Object.assign(st, { open: true, local: [], remote: [], recent: [], taken: [], query: '', tab: 'local' }));
afterEach(() => cleanup());

describe('BranchPicker', () => {
  it('shows local branches on the Local tab and a worktree badge for taken ones', () => {
    st.local = [{ name: 'main', ts: 0 }, { name: 'wip', ts: 0 }];
    st.taken = ['wip'];
    const { getByText, getAllByText } = render(BranchPicker);
    expect(getByText('main')).toBeTruthy();
    expect(getByText('worktree')).toBeTruthy();
    expect(getAllByText(/main|wip/).length).toBeGreaterThan(0);
  });

  it('search filters across local+remote and ignores tabs', async () => {
    st.local = [{ name: 'main', ts: 0 }];
    st.remote = [{ name: 'origin/feat', ts: 0 }];
    const { getByPlaceholderText, getByText, queryByText } = render(BranchPicker);
    await fireEvent.input(getByPlaceholderText('Search branches…'), { target: { value: 'feat' } });
    expect(getByText('origin/feat')).toBeTruthy();
    expect(queryByText('main')).toBeNull();
  });

  it('clicking close resolves (closes the store)', async () => {
    const { getByTitle } = render(BranchPicker);
    await fireEvent.click(getByTitle('Close (Esc)'));
    expect(st.open).toBe(false);
    resolvePick(null); // no-op: resolver already cleared
  });
});
