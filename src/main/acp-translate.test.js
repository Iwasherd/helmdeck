import { describe, expect, it } from 'vitest';
import { acpModels, acpPermissionOutcome, acpPrompt, createAcpTranslator } from './acp-translate.js';

describe('ACP translation', () => {
  it('waits for the arguments of a tool and shows one card with its result', () => {
    const t = createAcpTranslator();
    expect(t.update({ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'Edit', status: 'pending', rawInput: {} })).toEqual([]);
    const diff = [{ type: 'diff', path: '/w/a.js', oldText: 'x', newText: 'y' }];
    const [card] = t.update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', kind: 'edit', rawInput: {}, content: diff });
    expect(card.message.content[0]).toEqual({
      type: 'tool_use', id: 'a', name: 'Edit', input: { file_path: '/w/a.js', old_string: 'x', new_string: 'y' },
    });
    const done = t.update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'denied' } }] });
    expect(done).toHaveLength(1);
    expect(done[0].message.content[0]).toEqual({ type: 'tool_result', tool_use_id: 'a', is_error: true, content: 'denied' });
  });

  it('closes the text before a tool card', () => {
    const t = createAcpTranslator({ model: () => 'm' });
    t.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Looking' } });
    const events = t.update({ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'x.js', kind: 'read', status: 'in_progress', locations: [{ path: '/w/x.js' }] });
    expect(events.map((e) => e.message.content[0])).toEqual([
      { type: 'text', text: 'Looking' },
      { type: 'tool_use', id: 'a', name: 'Read', input: { file_path: '/w/x.js' } },
    ]);
    expect(t.flush()).toEqual([]);
  });

  it('reports the context size and ignores thoughts', () => {
    const t = createAcpTranslator();
    expect(t.update({ sessionUpdate: 'usage_update', used: 10, size: 100 })).toEqual([{ type: 'deck:context', used: 10, size: 100 }]);
    expect(t.update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' } })).toEqual([]);
  });

  it('reads models from both protocol shapes', () => {
    expect(acpModels({ configOptions: [{ id: 'model', category: 'model', currentValue: 'a', options: [{ name: 'Group', options: [{ value: 'a', name: 'A' }] }] }] }))
      .toEqual({ configId: 'model', current: 'a', models: [{ id: 'a', name: 'A' }] });
    expect(acpModels({
      configOptions: [{ id: 'model', category: 'model', currentValue: 'a', options: [{ value: 'a', name: 'A' }] }],
      models: { availableModels: [{ modelId: 'a', _meta: { totalContextTokens: 256000 } }] },
    }).models).toEqual([{ id: 'a', name: 'A', contextWindow: 256000 }]);
    expect(acpModels({})).toEqual({ configId: '', current: '', models: [] });
  });

  it('converts images and cancels when no option matches', () => {
    expect(acpPrompt([{ type: 'image', source: { media_type: 'image/png', data: 'AA' } }])).toEqual([{ type: 'image', mimeType: 'image/png', data: 'AA' }]);
    expect(acpPermissionOutcome([{ optionId: 'y', kind: 'allow_once' }], false)).toEqual({ outcome: { outcome: 'cancelled' } });
  });
});
