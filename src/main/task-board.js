import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { splitTaskBlocks, taskCardText } from '../shared/task-block.js';

// The task board of a project: <baseDir>/<projectId>.json. The agent and the user both move tasks;
// only the user pins and removes them. Each task keeps its own history here, because the project
// chat is bounded and the agent forgets old turns when its context is compacted.
//
// The same data is written as Markdown for the agent: <baseDir>/<projectId>/index.md and one file
// per task. The agent reads the file of a task when it needs it, so the history costs no tokens
// in other turns. The files are output only: the board never reads them back.

const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const DEFAULT_STEPS = ['Analyze', 'Do', 'Check', 'Close'];
const MAX_TASKS = 200;
const MAX_STEPS = 8;
const MAX_ACTIONS = 12;
const MAX_PROMPTS = 30;
const MAX_PROMPT_CHARS = 4000;
const MAX_MESSAGES = 500;
const MAX_NOTE_CHARS = 1000;
const STATES = ['active', 'waiting', 'done'];
const MAX_MESSAGE_CHARS = 64 * 1024;

const line = (value, max) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const webUrl = (value) => (/^https?:\/\//i.test(String(value || '')) ? String(value).slice(0, 2000) : '');

function cleanSteps(value) {
  const steps = (Array.isArray(value) ? value : []).map((step) => line(step, 60)).filter(Boolean).slice(0, MAX_STEPS);
  return steps.length ? steps : null;
}

// Shown while the agent gave no action for the current step.
const DEFAULT_ACTION = {
  label: 'Draft a message',
  prompt: 'Draft a message to the person I need for the current step of this task. Use what is known so far and the language I normally use with this person. Put only the message text in one ```message block, so that I can copy it. Do not send it.',
};

function cleanPrompt(value) {
  const label = line(value?.label, 40);
  const prompt = String(value?.prompt ?? '').trim().slice(0, MAX_PROMPT_CHARS);
  return label && prompt ? { label, prompt } : null;
}

// Prompts the agent prepared for this task. `step` is the number of the step they belong to.
function cleanActions(value) {
  return (Array.isArray(value) ? value : []).slice(0, MAX_ACTIONS).flatMap((row) => {
    const action = cleanPrompt(row);
    return action ? [{ ...action, step: Math.trunc(Number(row.step)) || 0 }] : [];
  });
}

const clampStep = (value, steps) => Math.min(Math.max(Math.trunc(Number(value)) || 0, 0), steps.length - 1);

function publicTask({ messages, actions = [], ...task }) {
  const current = actions.filter(({ step }) => !step || step === task.step + 1)
    .map(({ label, prompt }) => ({ label, prompt }));
  return { ...task, actions: current.length ? current : [DEFAULT_ACTION], messageCount: messages.length };
}

const taskName = (task) => [task.key, task.title === task.key ? '' : task.title].filter(Boolean).join(' — ');
const stepText = (task) => (task.state === 'done'
  ? 'Done'
  : `Step ${task.step + 1} of ${task.steps.length}: ${task.steps[task.step]}${task.state === 'waiting' ? ' (waiting)' : ''}`);
const clock = (ts) => new Date(ts).toISOString().slice(0, 16).replace('T', ' ');

function indexMarkdown(tasks) {
  const rows = (done) => tasks.filter((task) => (task.state === 'done') === done)
    .map((task) => `- ${taskName(task)} · ${stepText(task)} · ${task.id}.md`);
  return ['# Open tasks', ...rows(false), '', '# Done', ...rows(true), ''].join('\n');
}

// Facts and moves come first, so the agent can stop reading before the conversation.
function taskMarkdown(task) {
  const moves = task.messages.filter((message) => message.role === 'info');
  const talk = task.messages.filter((message) => message.role !== 'info');
  return [
    `# ${taskName(task)}`,
    task.url,
    stepText(task),
    `Steps: ${task.steps.map((step, index) => `${index + 1}. ${step}`).join(' · ')}`,
    `\n## Known so far\n${task.summary || '(nothing yet)'}`,
    `\n## History (UTC)\n${moves.map(({ ts, text }) => `- ${clock(ts)} ${text}`).join('\n') || '(no moves yet)'}`,
    `\n## Conversation (UTC)\n${talk.map(({ ts, role, text }) => `### ${role} ${clock(ts)}\n${text}`).join('\n\n') || '(empty)'}`,
  ].filter(Boolean).join('\n').concat('\n');
}

// The oldest messages leave first; the moves stay as long as there is something else to drop.
function withMessage(messages, message) {
  const next = [...messages, message];
  if (next.length <= MAX_MESSAGES) return next;
  const drop = Math.max(next.findIndex((item) => item.role !== 'info'), 0);
  return next.filter((_item, index) => index !== drop);
}

// A move or a note of the agent, kept in the history of the task.
function logMove(task, old, note = '') {
  const moved = !!old && (old.step !== task.step || old.state !== task.state);
  if (!moved && !note) return task;
  const text = [stepText(task), note].filter(Boolean).join(' — ');
  return { ...task, messages: withMessage(task.messages, { id: randomBytes(6).toString('hex'), role: 'info', text, ts: Date.now() }) };
}

export function createTaskBoard(baseDir, { onChange = () => {} } = {}) {
  const boards = new Map();
  const turns = new Map(); // projectId → id of the task the current turn belongs to
  const chatMessages = new Map(); // projectId → user message of a turn in the project chat

  function file(projectId) {
    if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) throw new Error('Invalid project id');
    return join(baseDir, `${projectId}.json`);
  }

  function load(projectId) {
    const path = file(projectId);
    if (!boards.has(projectId)) {
      let saved = {};
      try {
        saved = JSON.parse(readFileSync(path, 'utf8'));
      } catch (error) {
        // An unreadable board must not be replaced by an empty one.
        if (error?.code !== 'ENOENT') throw error;
      }
      boards.set(projectId, {
        tasks: Array.isArray(saved.tasks) ? saved.tasks : [],
        prompts: Array.isArray(saved.prompts) ? saved.prompts : [],
      });
    }
    return boards.get(projectId);
  }

  const board = (projectId) => load(projectId).tasks;

  const memoryDir = (projectId) => file(projectId).replace(/\.json$/, '');

  function writeMemory(projectId, tasks, before = []) {
    const dir = memoryDir(projectId);
    const fresh = !existsSync(join(dir, 'index.md'));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const task of tasks) {
      if (fresh || !before.includes(task)) writeFileSync(join(dir, `${task.id}.md`), taskMarkdown(task), { mode: 0o600 });
    }
    for (const { id } of before) {
      if (!tasks.some((task) => task.id === id)) rmSync(join(dir, `${id}.md`), { force: true });
    }
    writeFileSync(join(dir, 'index.md'), indexMarkdown(tasks), { mode: 0o600 });
  }

  function save(projectId, tasks, prompts = load(projectId).prompts) {
    const before = load(projectId).tasks;
    boards.set(projectId, { tasks, prompts });
    const path = file(projectId);
    mkdirSync(baseDir, { recursive: true, mode: 0o700 });
    writeFileSync(`${path}.tmp`, JSON.stringify({ tasks, prompts }, null, 2), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
    writeMemory(projectId, tasks, before);
    onChange(projectId, snapshot(projectId));
  }

  function find(projectId, taskId) {
    const task = board(projectId).find((item) => item.id === taskId);
    if (!task) throw new Error('This task is no longer on the board');
    return task;
  }

  function snapshot(projectId) {
    const { tasks, prompts } = load(projectId);
    return { tasks: tasks.map(publicTask), prompts, currentTaskId: turns.get(projectId) || '' };
  }

  function publish(projectId, rows) {
    const tasks = [...board(projectId)];
    const now = Date.now();
    const ids = new Set();
    for (const row of rows) {
      const key = line(row.key, 60);
      const title = line(row.title, 160) || key;
      // The agent can add a key later or leave it out, so the title also identifies a task.
      const byKey = key ? tasks.findIndex((task) => task.key.toUpperCase() === key.toUpperCase()) : -1;
      const index = byKey >= 0 ? byKey : tasks.findIndex((task) => (
        (!key || !task.key) && task.title.toLowerCase() === title.toLowerCase()));
      const old = tasks[index];
      const steps = cleanSteps(row.steps) || old?.steps || DEFAULT_STEPS;
      const task = {
        ...(old || {
          id: randomBytes(6).toString('hex'),
          state: 'active',
          step: 0,
          pinned: false,
          createdAt: now,
          messages: [],
        }),
        key: old?.key || key,
        title: line(row.title, 160) || old?.title || key,
        url: webUrl(row.url) || old?.url || '',
        summary: String(row.summary ?? '').trim().slice(0, 4000) || old?.summary || '',
        steps,
        // Actions belong to step numbers, so they do not survive a new list of steps.
        actions: Array.isArray(row.actions) ? cleanActions(row.actions)
          : (old && steps.join('\n') === old.steps.join('\n') ? old.actions || [] : []),
        updatedAt: now,
      };
      if (STATES.includes(row.state)) task.state = row.state;
      if (task.state === 'done') task.pinned = false;
      task.step = clampStep(row.step == null ? task.step : row.step - 1, steps);
      const logged = logMove(task, old, line(row.note, MAX_NOTE_CHARS));
      if (old) tasks[index] = logged;
      else if (tasks.length < MAX_TASKS) tasks.push(logged);
      ids.add(logged.id);
    }
    save(projectId, tasks);
    return [...ids];
  }

  function addMessage(projectId, taskId, message) {
    const text = String(message.text || '').trim().slice(0, MAX_MESSAGE_CHARS);
    const id = message.id || randomBytes(6).toString('hex');
    save(projectId, board(projectId).map((task) => (
      task.id !== taskId || !text || task.messages.some((item) => item.id === id) ? task : {
        ...task,
        updatedAt: Date.now(),
        messages: withMessage(task.messages, { id, role: message.role, text, ts: Date.now() }),
      })));
  }

  return {
    snapshot,

    // Folder with the Markdown memory of the tasks. The agent gets this path when it starts.
    memoryDir(projectId) {
      const dir = memoryDir(projectId);
      if (!existsSync(join(dir, 'index.md'))) writeMemory(projectId, board(projectId));
      return dir;
    },

    messages(projectId, taskId) {
      return find(projectId, taskId).messages;
    },

    // User actions. A task that is done leaves the pinned place.
    update(projectId, taskId, patch = {}) {
      const current = find(projectId, taskId);
      const next = { ...current, updatedAt: Date.now() };
      if (STATES.includes(patch.state)) next.state = patch.state;
      if (patch.step !== undefined) next.step = clampStep(patch.step, next.steps);
      if (patch.pinned !== undefined) next.pinned = !!patch.pinned;
      if (next.state === 'done') next.pinned = false;
      save(projectId, board(projectId).map((task) => {
        if (task.id === taskId) return logMove(next, current);
        return next.pinned && task.pinned ? { ...task, pinned: false } : task;
      }));
      return snapshot(projectId);
    },

    remove(projectId, taskId) {
      find(projectId, taskId);
      if (turns.get(projectId) === taskId) turns.delete(projectId);
      save(projectId, board(projectId).filter((task) => task.id !== taskId));
      return snapshot(projectId);
    },

    // Prompts of the user, offered in every task of the project.
    savePrompt(projectId, value) {
      const prompt = cleanPrompt(value);
      if (!prompt) throw new Error('A prompt needs a name and a text');
      const { tasks, prompts } = load(projectId);
      const exists = prompts.some((item) => item.id === value.id);
      if (!exists && prompts.length >= MAX_PROMPTS) throw new Error(`A project can have ${MAX_PROMPTS} prompts`);
      save(projectId, tasks, exists
        ? prompts.map((item) => (item.id === value.id ? { id: item.id, ...prompt } : item))
        : [...prompts, { id: randomBytes(6).toString('hex'), ...prompt }]);
      return snapshot(projectId);
    },

    removePrompt(projectId, promptId) {
      const { tasks, prompts } = load(projectId);
      save(projectId, tasks, prompts.filter((item) => item.id !== promptId));
      return snapshot(projectId);
    },

    // Starts a turn. With a task it returns the card for the agent, so it can continue without
    // a new analysis. Without a task the message waits here: if the answer moves one task, this
    // exchange also goes to the history of that task.
    beginTurn(projectId, taskId, { id, text } = {}) {
      if (!taskId) {
        chatMessages.set(projectId, { id, role: 'user', text });
        if (turns.delete(projectId)) onChange(projectId, snapshot(projectId));
        return '';
      }
      const task = find(projectId, taskId);
      turns.set(projectId, taskId);
      addMessage(projectId, taskId, { id, role: 'user', text });
      return taskCardText([
        `[Helmdeck task: ${[task.key, task.title].filter(Boolean).join(' — ')}]`,
        task.url,
        stepText(task),
        task.summary ? `Known so far: ${task.summary}` : '',
        `Full history: ${join(memoryDir(projectId), `${taskId}.md`)}`,
      ]);
    },

    // Watches the event stream of the project's agent.
    handleEvent(projectId, event) {
      const taskId = turns.get(projectId);
      if (event?.type === 'deck:error' && taskId) {
        addMessage(projectId, taskId, { role: 'error', text: event.error || 'Agent error' });
        return;
      }
      if (event?.type !== 'assistant' || event.parent_tool_use_id || event.message?.phase === 'commentary') return;
      const source = (Array.isArray(event.message?.content) ? event.message.content : [])
        .filter((block) => block?.type === 'text').map((block) => block.text || '').join('\n');
      if (!source) return;
      const { rows, text } = splitTaskBlocks(source);
      const published = rows.length ? publish(projectId, rows) : [];
      const chatMessage = chatMessages.get(projectId);
      if (taskId) addMessage(projectId, taskId, { role: 'assistant', text });
      else if (published.length === 1 && chatMessage) {
        addMessage(projectId, published[0], chatMessage);
        addMessage(projectId, published[0], { role: 'assistant', text });
      }
    },
  };
}
