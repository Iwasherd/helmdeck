import { query } from '@anthropic-ai/claude-agent-sdk';
import { claudeExecutableOption } from './claude-executable.js';

// Labels chat messages with topics through a separate cheap Haiku session (outside the chat).
// Same persistent-session shape as Classifier, but returns JSON and falls back to an empty
// result on timeout/error so a slow model never blocks the UI.

export const MESSAGE_CHARS = 1500;
export const MAX_TOPICS_PER_MESSAGE = 2;
const PROMPT_TEXT_CHARS = 500;

const KINDS = new Set(['ticket', 'incident']);

export const TOPIC_SYSTEM_PROMPT = `You label chat messages of a software engineer's work session with topics.
A topic is either a tracker ticket (a key like ABC-123, or a GitHub issue/PR like #123 with repo context) or a named, ongoing incident/workstream without a ticket (a short 2-4 word title, for example "ZignSec key").
Prefer existing topics. Reuse an existing topic id whenever the message fits it, even if the wording differs.
A message may belong to 0-2 topics. Most messages belong to 0 or 1.
Do NOT create topics for chit-chat, generic how-to questions, or one-off commands.
Custom topics (kind "custom") have a "prompt" describing what belongs there. Assign a message to a custom topic when it fits that description. Never create custom topics.
Assistant messages usually continue the topic of the preceding user message.
Messages marked "context": true are only background for the messages that follow them. Do not label them.
The user turn is a JSON object with "topics" (existing topics: id, key, title, kind, prompt) and "messages" (each labeled message has an index "i", a "role" and a "text").
Return ONLY JSON, with no prose and no code fences:
{"assign":[{"i":0,"topics":["<existing topic id>"],"new":[{"key":"PAY-1511 or empty","title":"short title","kind":"ticket|incident"}]}]}
Include only messages that belong to at least one topic. Use "kind":"ticket" only when "key" is a real tracker key.`;

function clip(text, max) {
  const value = String(text ?? '').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

// Pure: the user-turn text for one classification call.
export function buildTopicPrompt({ topics = [], messages = [] } = {}) {
  const topicList = topics.map((t) => ({
    id: t.id, key: t.key || '', title: t.title || '', kind: t.kind || 'incident',
    prompt: clip(t.prompt, PROMPT_TEXT_CHARS),
  }));
  const messageList = messages.map((m) => {
    const out = {};
    if (m.context) out.context = true;
    else out.i = m.i;
    out.role = m.role === 'assistant' ? 'assistant' : 'user';
    out.text = clip(m.text, MESSAGE_CHARS);
    return out;
  });
  return `${JSON.stringify({ topics: topicList, messages: messageList })}`;
}

function extractJson(text) {
  const raw = String(text ?? '');
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = fenced ? [fenced[1], raw] : [raw];
  for (const source of candidates) {
    const start = source.indexOf('{');
    const end = source.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try { return JSON.parse(source.slice(start, end + 1)); } catch { /* try next candidate */ }
  }
  return null;
}

// Pure: tolerant parse of the model reply → [{ i, topics: [id], new: [{key,title,kind}] }].
export function parseTopicResult(text, { topics = [], count = 0 } = {}) {
  const data = extractJson(text);
  if (!data || !Array.isArray(data.assign)) return [];
  const known = new Set(topics.map((t) => t.id));
  const byIndex = new Map();
  for (const entry of data.assign) {
    if (!entry || !Number.isInteger(entry.i) || entry.i < 0 || entry.i >= count) continue;
    const ids = [];
    for (const id of Array.isArray(entry.topics) ? entry.topics : []) {
      if (typeof id === 'string' && known.has(id) && !ids.includes(id)) ids.push(id);
    }
    const fresh = [];
    for (const item of Array.isArray(entry.new) ? entry.new : []) {
      if (!item || typeof item !== 'object' || !KINDS.has(item.kind)) continue;
      const title = typeof item.title === 'string' ? item.title.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
      const key = typeof item.key === 'string' ? item.key.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
      if (!title && !key) continue;
      fresh.push({ key, title: title || key, kind: item.kind });
    }
    const prior = byIndex.get(entry.i) || { i: entry.i, topics: [], new: [] };
    for (const id of ids) if (!prior.topics.includes(id)) prior.topics.push(id);
    prior.new.push(...fresh);
    byIndex.set(entry.i, prior);
  }
  const result = [];
  for (const item of [...byIndex.values()].sort((a, b) => a.i - b.i)) {
    item.topics = item.topics.slice(0, MAX_TOPICS_PER_MESSAGE);
    item.new = item.new.slice(0, MAX_TOPICS_PER_MESSAGE - item.topics.length);
    if (item.topics.length || item.new.length) result.push(item);
  }
  return result;
}

export class TopicClassifier {
  constructor({ model = 'haiku', timeoutMs = 45_000, recreateEvery = 30, queryFn = query } = {}) {
    this.model = model;
    this.timeoutMs = timeoutMs;
    this.recreateEvery = recreateEvery;
    this.queryFn = queryFn;
    this.q = null;
    this.gen = 0; // identifies the live session so late replies of a dropped one are ignored
    this.inputs = [];
    this.notify = null;
    this.pending = null;
    this.buf = '';
    this.turns = 0;
    this.chain = Promise.resolve();
  }

  _start() {
    if (this.q) return;
    const self = this;
    const gen = ++this.gen;
    this.buf = '';
    this.inputs = [];
    async function* input() {
      while (self.gen === gen) {
        if (!self.inputs.length) {
          await new Promise((r) => { self.notify = r; });
          continue; // re-check the generation: a dropped session must not take new input
        }
        yield self.inputs.shift();
      }
    }
    const q = this.queryFn({
      prompt: input(),
      options: {
        ...claudeExecutableOption(),
        model: this.model,
        env: { ...process.env, ANTHROPIC_API_KEY: undefined }, // subscription, not a paid key
        systemPrompt: TOPIC_SYSTEM_PROMPT,
        allowedTools: [],
      },
    });
    this.q = q;
    (async () => {
      try {
        for await (const msg of q) {
          if (self.gen !== gen) return;
          if (msg.type === 'assistant') {
            for (const b of msg.message?.content || []) if (b.type === 'text') self.buf += b.text;
          } else if (msg.type === 'result') {
            const text = self.buf;
            self.buf = '';
            self._settle(text);
          }
        }
      } catch {
        // fall through: the pending request gets an empty result below
      }
      if (self.gen === gen) {
        self._settle(null);
        self.q = null; // recreated on the next request
      }
    })();
  }

  _settle(text) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
    pending.resolve(text);
  }

  _drop() {
    const q = this.q;
    this.gen += 1;
    this.q = null;
    this.turns = 0;
    this.buf = '';
    try { q?.interrupt?.(); } catch { /* already closed */ }
    if (this.notify) { this.notify(); this.notify = null; }
  }

  // Resolves with the raw reply text, or null on timeout/failure.
  _one(text) {
    return new Promise((resolve) => {
      if (this.q && this.turns >= this.recreateEvery) this._drop();
      this._start();
      this.turns += 1;
      const timer = setTimeout(() => {
        if (this.pending?.timer !== timer) return;
        this._settle(null);
        this._drop(); // a late reply must not leak into the next request
      }, this.timeoutMs);
      this.pending = { resolve, timer };
      this.buf = '';
      this.inputs.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
      if (this.notify) { this.notify(); this.notify = null; }
    });
  }

  // → { assign: [{ i, topics, new }], failed: boolean }
  classify({ topics = [], messages = [] } = {}) {
    const count = messages.filter((m) => !m.context).length;
    const run = async () => {
      if (!count) return { assign: [], failed: false };
      let reply = null;
      try { reply = await this._one(buildTopicPrompt({ topics, messages })); } catch { reply = null; }
      if (reply == null) return { assign: [], failed: true };
      return { assign: parseTopicResult(reply, { topics, count }), failed: false };
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => {});
    return next;
  }

  stop() { this._drop(); }
}
