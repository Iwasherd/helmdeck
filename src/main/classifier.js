import { query } from '@anthropic-ai/claude-agent-sdk';
import { claudeExecutableOption } from './claude-executable.js';

// Model router that runs in a SEPARATE cheap session (Haiku), outside the main chat:
// classifies the task and returns the right tier: 'haiku' | 'sonnet' | 'opus'.
// Persistent session (like SessionManager): the first call warms up the CLI, later calls are fast.

const SYS = `You are a model router for a coding assistant. For EACH user message, decide the model tier required and reply with EXACTLY one lowercase word and nothing else:
- "haiku" — trivial/mechanical: rename, fix a typo, formatting, yes/no, a tiny one-line edit, a simple factual lookup, a short follow-up like "continue".
- "sonnet" — ordinary coding: implement a function/endpoint, a normal bug fix, edits within a file or two, write tests, straightforward features.
- "opus" — hard reasoning: architecture/design decisions, cross-codebase or risky refactors, subtle concurrency/performance/security bugs, multi-step planning, deep "why" root-cause analysis.
Answer with only one word: haiku, sonnet, or opus.`;

const VALID = new Set(['haiku', 'sonnet', 'opus']);

export class Classifier {
  constructor({ model = 'haiku' } = {}) {
    this.model = model;
    this.q = null;
    this.inputs = [];
    this.notify = null;
    this.pending = null; // { resolve } of the current classification request
    this.buf = '';
    this.turns = 0;
    this.chain = Promise.resolve('sonnet'); // serialize requests
  }

  _start() {
    if (this.q) return;
    const self = this;
    this.buf = '';
    async function* input() {
      while (true) {
        while (!self.inputs.length) { await new Promise((r) => { self.notify = r; }); }
        yield self.inputs.shift();
      }
    }
    this.q = query({
      prompt: input(),
      options: {
        ...claudeExecutableOption(),
        model: this.model,
        env: { ...process.env, ANTHROPIC_API_KEY: undefined }, // subscription, not a paid key
        systemPrompt: SYS,        // plain string -> no claude_code preset and its tools
        allowedTools: [],         // the classifier needs no tools
      },
    });
    (async () => {
      try {
        for await (const msg of this.q) {
          if (msg.type === 'assistant') {
            for (const b of msg.message?.content || []) if (b.type === 'text') self.buf += b.text;
          } else if (msg.type === 'result') {
            const m = (self.buf || '').toLowerCase().match(/haiku|sonnet|opus/);
            const pick = m && VALID.has(m[0]) ? m[0] : 'sonnet';
            self.buf = '';
            if (self.pending) { self.pending.resolve(pick); self.pending = null; }
          }
        }
      } catch {
        if (self.pending) { self.pending.resolve('sonnet'); self.pending = null; }
        self.q = null; // recreate on the next request
      }
    })();
  }

  _push(text) {
    this.inputs.push({
      type: 'user',
      message: { role: 'user', content: String(text || '').slice(0, 4000) },
      parent_tool_use_id: null,
    });
    if (this.notify) { this.notify(); this.notify = null; }
  }

  _one(text) {
    return new Promise((resolve) => {
      this._start();
      // the classifier history grows over time, so recreate it every 40 requests
      if (this.turns >= 40) { try { this.q?.interrupt?.(); } catch {} this.q = null; this.turns = 0; this._start(); }
      this.turns += 1;
      this.pending = { resolve };
      this.buf = '';
      this._push(text);
      // safety net: if there is no answer within 8s, use sonnet
      setTimeout(() => { if (this.pending) { this.pending.resolve('sonnet'); this.pending = null; } }, 8000);
    });
  }

  classify(text) {
    this.chain = this.chain.then(() => this._one(text), () => this._one(text));
    return this.chain;
  }

  stop() { try { this.q?.interrupt?.(); } catch {} this.q = null; }
}
