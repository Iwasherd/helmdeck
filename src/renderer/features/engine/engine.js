// Engine switcher UI. The main process owns the actual stop/update/start/handoff sequence,
// so Desktop and remote clients use one atomic switching path.
import deck from '../../shared/ipc/deck.js';
import { activeProject, sessionState, state } from '../../entities/session/session.js';
import { addInfo } from '../chat/ledger.js';
import { chatHeader, snapshotRecords } from '../chat/model.svelte.js';
import { promptMenu } from '../../shared/ui/context-menu.svelte.js';
import { ENGINES, engineLabel, projectEngine } from '../../lib/engines.js';
import { runHeaderAction } from '../header-menus/header-actions.js';
import { renderModelChip } from '../model-picker/model-picker.js';
import { setSessionLock, clearSessionLock } from '../composer/lock.js';
import { registerUiActions } from '../shell/ui-actions.js';
import { renderProjects } from '../projects/projects.js';
import { dispatchNextQueued } from '../composer/composer.js';

const PROVIDERS = {
  claude: 'Anthropic (Claude subscription)',
  codex: 'OpenAI (ChatGPT subscription)',
  grok: 'xAI (SuperGrok subscription)',
  google: 'Google AI Pro / Ultra (Antigravity)',
};

export function renderEngineChip(project) {
  chatHeader.engine = project ? `⚙ ${engineLabel(projectEngine(project))}` : '';
}

// mode: 'full' (prime the new engine now, blocking) | 'silent' (context rides the next
// message, no extra turn) | 'fresh' (switch only, no context carried).
export async function switchEngine(target, mode = 'full') {
  const proj = activeProject();
  if (!proj) return;
  const cur = projectEngine(proj);
  if (target === cur) return;
  const id = proj.id;
  const s = sessionState(id);
  if (s.locked) return; // a transfer / compaction is already running

  if (mode === 'full') setSessionLock(id, `Transferring context to ${engineLabel(target)}…`);
  try {
    await deck.switchEngine(id, target, mode, snapshotRecords());
  } catch (err) {
    clearSessionLock(id);
    addInfo(id, `Failed to switch to ${engineLabel(target)}: ${err?.message || err}`);
  }
}

export function initEnginePicker() {
  deck.onEngineSwitched?.((payload = {}) => {
    const updated = payload.project;
    if (!updated?.id) return;
    const project = state.projects.find((item) => item.id === updated.id);
    if (project) Object.assign(project, updated);
    const s = sessionState(updated.id);
    s.engine = projectEngine(updated);
    s.running = updated.agentState?.connected !== false;
    if (payload.mode === 'full') {
      s.handoffPending = true;
      setSessionLock(updated.id, `Transferring context to ${engineLabel(payload.to)}…`);
    }
    const detail = payload.mode === 'full'
      ? 'transferring context now…'
      : payload.mode === 'silent'
        ? 'prior context will travel with the next message.'
        : 'fresh start with no prior context.';
    const source = payload.source === 'mobile' ? ' from mobile' : '';
    addInfo(updated.id, `🔁 Switched to ${engineLabel(payload.to)}${source} — ${detail}`);
    if (state.activeId === updated.id) {
      renderEngineChip(project || updated);
      renderModelChip(project || updated);
    }
    renderProjects();
    void dispatchNextQueued(updated.id);
  });
  registerUiActions({
    'engine:pick': async (e) => {
    e.stopPropagation();
    const chip = e.currentTarget;
    const proj = activeProject();
    if (!proj) return;
    const cur = projectEngine(proj);
    const mark = (v) => (cur === v ? '● ' : '   ');
    const target = await promptMenu(chip, [
      ...Object.keys(ENGINES).map((engine) => ({
        label: `${mark(engine)}${engineLabel(engine)} — ${PROVIDERS[engine]}`, value: engine,
      })),
      { sep: true },
      { label: 'Integrations — check subscriptions and sign in…', value: 'integrations' },
    ]);
    if (target === 'integrations') return runHeaderAction('integrations');
    if (state.activeId !== proj.id || projectEngine(activeProject()) !== cur) return;
    if (!target || target === cur) return;
    // Second step: how much context to carry over.
    const mode = await promptMenu(chip, [
      { label: `Full transfer — prime ${engineLabel(target)} with the conversation now`, value: 'full' },
      { label: 'Silent transfer — context rides your next message (no extra turn)', value: 'silent' },
      { label: 'Fresh start — switch only, carry no context', value: 'fresh' },
    ]);
    if (!mode || state.activeId !== proj.id || projectEngine(activeProject()) !== cur) return;
    switchEngine(target, mode);
    },
  });
}
