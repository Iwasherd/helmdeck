import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { splitTaskBlocks, taskCardText } from '../shared/task-block.js';

// The task board of a project: <baseDir>/<projectId>.json. The agent adds tasks and keeps their
// summaries; only the user moves, closes, pins and removes them. Each task keeps its own
// conversation here, because the project chat is bounded and drops old messages.

const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const DEFAULT_STEPS = ['Analyze', 'Do', 'Check', 'Close'];
const MAX_TASKS = 200;
const MAX_STEPS = 8;
const MAX_MESSAGES = 200;
const MAX_MESSAGE_CHARS = 64 * 1024;

const line = (value, max) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const webUrl = (value) => (/^https?:\/\//i.test(String(value || '')) ? String(value).slice(0, 2000) : '');

function cleanSteps(value) {
  const steps = (Array.isArray(value) ? value : []).map((step) => line(step, 60)).filter(Boolean).slice(0, MAX_STEPS);
  return steps.length ? steps : null;
}

const clampStep = (value, steps) => Math.min(Math.max(Math.trunc(Number(value)) || 0, 0), steps.length - 1);

function publicTask({ messages, ...task }) {
  return { ...task, messageCount: messages.length };
}

export function createTaskBoard(baseDir, { onChange = () => {} } = {}) {
  const boards = new Map();
  const turns = new Map(); // projectId → id of the task the current turn belongs to

  function file(projectId) {
    if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) throw new Error('Invalid project id');
    return join(baseDir, `${projectId}.json`);
  }

  function board(projectId) {
    const path = file(projectId);
    if (!boards.has(projectId)) {
      let tasks = [];
      try {
        tasks = JSON.parse(readFileSync(path, 'utf8')).tasks;
      } catch (error) {
        // An unreadable board must not be replaced by an empty one.
        if (error?.code !== 'ENOENT') throw error;
      }
      boards.set(projectId, Array.isArray(tasks) ? tasks : []);
    }
    return boards.get(projectId);
  }

  function save(projectId, tasks) {
    boards.set(projectId, tasks);
    const path = file(projectId);
    mkdirSync(baseDir, { recursive: true, mode: 0o700 });
    writeFileSync(`${path}.tmp`, JSON.stringify({ tasks }, null, 2), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
    onChange(projectId, snapshot(projectId));
  }

  function find(projectId, taskId) {
    const task = board(projectId).find((item) => item.id === taskId);
    if (!task) throw new Error('This task is no longer on the board');
    return task;
  }

  function snapshot(projectId) {
    return { tasks: board(projectId).map(publicTask), currentTaskId: turns.get(projectId) || '' };
  }

  function publish(projectId, rows) {
    const tasks = [...board(projectId)];
    const now = Date.now();
    for (const row of rows) {
      const key = line(row.key, 60);
      const title = line(row.title, 160) || key;
      const same = (task) => (key
        ? task.key.toUpperCase() === key.toUpperCase()
        : !task.key && task.title.toLowerCase() === title.toLowerCase());
      const index = tasks.findIndex(same);
      const old = tasks[index];
      const steps = cleanSteps(row.steps) || old?.steps || DEFAULT_STEPS;
      const task = {
        ...(old || {
          id: randomBytes(6).toString('hex'),
          key,
          state: row.state === 'waiting' ? 'waiting' : 'active',
          step: clampStep(row.step - 1, steps),
          pinned: false,
          createdAt: now,
          messages: [],
        }),
        title: line(row.title, 160) || old?.title || key,
        url: webUrl(row.url) || old?.url || '',
        summary: String(row.summary ?? '').trim().slice(0, 4000) || old?.summary || '',
        steps,
        updatedAt: now,
      };
      task.step = clampStep(task.step, steps);
      if (old) tasks[index] = task;
      else if (tasks.length < MAX_TASKS) tasks.push(task);
    }
    save(projectId, tasks);
  }

  function addMessage(projectId, taskId, message) {
    const text = String(message.text || '').trim().slice(0, MAX_MESSAGE_CHARS);
    const id = message.id || randomBytes(6).toString('hex');
    save(projectId, board(projectId).map((task) => (
      task.id !== taskId || !text || task.messages.some((item) => item.id === id) ? task : {
        ...task,
        updatedAt: Date.now(),
        messages: [...task.messages, { id, role: message.role, text, ts: Date.now() }].slice(-MAX_MESSAGES),
      })));
  }

  return {
    snapshot,

    messages(projectId, taskId) {
      return find(projectId, taskId).messages;
    },

    // User actions. A task that is done leaves the pinned place.
    update(projectId, taskId, patch = {}) {
      const current = find(projectId, taskId);
      const next = { ...current, updatedAt: Date.now() };
      if (['active', 'waiting', 'done'].includes(patch.state)) next.state = patch.state;
      if (patch.step !== undefined) next.step = clampStep(patch.step, next.steps);
      if (patch.pinned !== undefined) next.pinned = !!patch.pinned;
      if (next.state === 'done') next.pinned = false;
      save(projectId, board(projectId).map((task) => {
        if (task.id === taskId) return next;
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

    // Starts a turn. With a task it returns the card for the agent, so it can continue without
    // a new analysis; without a task the following answers stay in the project chat only.
    beginTurn(projectId, taskId, { id, text } = {}) {
      if (!taskId) {
        if (turns.delete(projectId)) onChange(projectId, snapshot(projectId));
        return '';
      }
      const task = find(projectId, taskId);
      turns.set(projectId, taskId);
      addMessage(projectId, taskId, { id, role: 'user', text });
      return taskCardText([
        `[Helmdeck task: ${[task.key, task.title].filter(Boolean).join(' — ')}]`,
        task.url,
        `Step ${task.step + 1} of ${task.steps.length}: ${task.steps[task.step]}`,
        task.summary ? `Known so far: ${task.summary}` : '',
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
      if (rows.length) publish(projectId, rows);
      if (taskId && text) addMessage(projectId, taskId, { role: 'assistant', text });
    },
  };
}
