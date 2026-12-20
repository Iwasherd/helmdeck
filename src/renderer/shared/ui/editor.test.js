import { describe, it, expect, vi, beforeEach } from 'vitest';
import { editorStore, openEditor, closeEditor, saveEditor, deleteEditor } from './editor.svelte.js';

beforeEach(() => Object.assign(editorStore, { open: false, name: '', desc: '', body: '', canDelete: false }));

describe('editor logic', () => {
  it('openEditor seeds the store from the entity and marks canDelete', () => {
    openEditor({ title: 'Edit', entity: { name: 'n', desc: 'd', body: 'b' }, onSave() {}, onDelete() {} });
    expect(editorStore).toMatchObject({ open: true, title: 'Edit', name: 'n', desc: 'd', body: 'b', canDelete: true });
  });

  it('openEditor with no entity is a create form (canDelete false, empty fields)', () => {
    openEditor({ title: 'New', onSave() {} });
    expect(editorStore).toMatchObject({ open: true, name: '', desc: '', body: '', canDelete: false });
  });

  it('saveEditor validates name+body and calls onSave with trimmed values', () => {
    const onSave = vi.fn();
    openEditor({ title: 'New', onSave });
    expect(saveEditor()).toBe(false); // empty → invalid, stays open
    expect(editorStore.open).toBe(true);
    editorStore.name = '  Hi  '; editorStore.desc = '  d '; editorStore.body = 'x';
    expect(saveEditor()).toBe(true);
    expect(onSave).toHaveBeenCalledWith({ name: 'Hi', desc: 'd', body: 'x' });
    expect(editorStore.open).toBe(false);
  });

  it('deleteEditor fires onDelete and closes; closeEditor closes', () => {
    const onDelete = vi.fn();
    openEditor({ title: 'Edit', entity: { name: 'n', body: 'b' }, onSave() {}, onDelete });
    deleteEditor();
    expect(onDelete).toHaveBeenCalled();
    expect(editorStore.open).toBe(false);
    openEditor({ title: 'New', onSave() {} });
    closeEditor();
    expect(editorStore.open).toBe(false);
  });
});
