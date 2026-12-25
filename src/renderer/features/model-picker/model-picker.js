// Model picker (like /model in the CLI). The chip text is reactive (chatHeader.model); the
// dropdown + apply logic live here. Engine-aware: concrete Claude/Codex models come from
// live runtime/API calls; Helmdeck keeps only mode choices such as default/auto/effort locally.
import deck from '../../shared/ipc/deck.js';
import { state, activeProject, sessionState } from '../../entities/session/session.js';
import { addInfo } from '../chat/ledger.js';
import { chatHeader } from '../chat/model.svelte.js';
import { promptMenu } from '../../shared/ui/context-menu.svelte.js';
import { ACP_ENGINES, engineModelKey, projectEngine } from '../../lib/engines.js';
import { registerUiActions } from '../shell/ui-actions.js';
import { applyCodexPreferences } from '../../../shared/codex-preferences.js';

const MODEL_LABEL = { '': 'default', auto: 'Auto', sonnet: 'Sonnet', opus: 'Opus', haiku: 'Haiku', opusplan: 'opusplan' };
// Friendly label for an alias or a concrete model id (claude-opus-4-8 → Opus 4.8).
function modelLabel(v) {
  if (v in MODEL_LABEL) return MODEL_LABEL[v];
  const m = /(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i.exec(v || '');
  if (m) return m[1][0].toUpperCase() + m[1].slice(1) + ' ' + m[2] + (m[3] ? '.' + m[3] : '');
  return v;
}

export function renderModelChip(project) {
  if (project && project.id !== state.activeId) return;
  project = project ? activeProject() : null;
  if (!project) { chatHeader.model = ''; return; }
  if (projectEngine(project) === 'codex') {
    const eff = project.codexEffort ? ` · ${project.codexEffort}` : '';
    const tier = project.codexServiceTier ? ` · ${project.codexServiceTier}` : '';
    chatHeader.model = `🧠 ${project.codexModel || 'default'}${eff}${tier}`;
  } else if (ACP_ENGINES.includes(projectEngine(project))) {
    chatHeader.model = `🧠 ${project[engineModelKey(projectEngine(project))] || 'default'}`;
  } else {
    chatHeader.model = `🧠 ${modelLabel(project.model || '')} · ${project.claudeEffort || 'high'}`;
  }
}

export async function setClaudeEffort(value) {
  const proj = activeProject();
  if (!proj || projectEngine(proj) !== 'claude') return;
  const effort = value || 'high';
  proj.claudeEffort = effort;
  await deck.updateProject(proj.id, { claudeEffort: effort });
  renderModelChip(proj);
  const id = state.activeId;
  if (id && sessionState(id).running) {
    const applied = await deck.setSessionEffort(id, effort);
    addInfo(id, applied
      ? `Claude effort → ${effort}`
      : `Claude effort → ${effort} (applies to the next session)`);
  }
}

export async function setModel(value) {
  const proj = activeProject();
  if (!proj) return;
  const id = state.activeId;

  if (projectEngine(proj) === 'codex') {
    applyCodexPreferences(state.projects, { codexModel: value });
    await deck.updateProject(proj.id, { codexModel: value });
    renderModelChip(proj);
    if (id && sessionState(id).running) addInfo(id, `Model → ${value || 'default'} (default for Codex sessions)`);
    return;
  }

  if (sessionState(id).busy || sessionState(id).sending) {
    addInfo(id, 'Model was not changed: wait for the agent to finish its current turn.');
    return false;
  }
  const engine = projectEngine(proj);
  const key = engineModelKey(engine);
  const previous = proj[key] || '';
  try {
    // Persist and publish only after the live CLI accepts the choice. In
    // particular setModel may reject newer models on an older CLI build.
    if (sessionState(id).running && value !== 'auto') {
      const applied = await deck.setSessionModel(id, value === '' ? undefined : value);
      if (!applied) throw new Error('The agent session changed. Open the model picker again.');
    }
    const current = state.projects.find((item) => item.id === id);
    if (!current || projectEngine(current) !== engine) return false;
    await deck.updateProject(id, { [key]: value });
    const saved = state.projects.find((item) => item.id === id);
    if (saved && projectEngine(saved) === engine) saved[key] = value;
    renderModelChip(proj);
  } catch (error) {
    // No optimistic mutation: a refused model leaves the header and persisted
    // preference unchanged, with the real CLI reason visible in the chat.
    addInfo(id, `Model was not changed (${modelLabel(previous)}): ${error?.message || error}`);
    return false;
  }
  if (value === 'auto') {
    addInfo(id, 'Auto model: Haiku classifies each request, then routes to haiku/sonnet/opus');
  } else if (sessionState(id).running) {
    addInfo(id, `Model → ${modelLabel(value)} (from the next turn)`);
  }
  return true;
}

export async function setCodexEffort(value) {
  const proj = activeProject();
  if (!proj) return;
  applyCodexPreferences(state.projects, { codexEffort: value });
  await deck.updateProject(proj.id, { codexEffort: value });
  renderModelChip(proj);
  const id = state.activeId;
  if (id && sessionState(id).running) addInfo(id, `Reasoning effort → ${value || 'default'} (default for Codex sessions)`);
}

export async function setCodexServiceTier(value) {
  const proj = activeProject();
  if (!proj) return;
  applyCodexPreferences(state.projects, { codexServiceTier: value });
  await deck.updateProject(proj.id, { codexServiceTier: value });
  renderModelChip(proj);
  const id = state.activeId;
  if (id && sessionState(id).running) addInfo(id, `Speed tier → ${value || 'default'} (default for Codex sessions)`);
}

async function openCodexModelMenu(proj, chip) {
  const curM = proj.codexModel || '';
  const curE = proj.codexEffort || '';
  const curT = proj.codexServiceTier || '';
  let models = [];
  try { models = await deck.engineModels('codex'); } catch { models = []; }
  if (!isCurrentPicker(proj, 'codex')) return;
  if (!Array.isArray(models)) models = [];
  const modelId = (m) => (typeof m === 'string' ? m : (m.id || m.slug || m.name || ''));
  const modelName = (m) => (typeof m === 'string' ? m : (m.name || m.display_name || modelId(m)));
  const selectedModel = models.find((m) => modelId(m) === curM) || models[0] || null;
  const reasoningLevels = Array.isArray(selectedModel?.supportedReasoning) ? selectedModel.supportedReasoning : [];
  const serviceTiers = Array.isArray(selectedModel?.serviceTiers) ? selectedModel.serviceTiers : [];
  const mark = (cur, v) => (cur === v ? '● ' : '   ');
  const items = [
    { label: `${mark(curM, '')}Model: default (codex config)`, value: 'model:' },
    ...(models.length
      ? models.map((m) => {
        const id = modelId(m);
        const name = modelName(m);
        return { label: `${mark(curM, id)}Model: ${name}${name !== id ? ` (${id})` : ''}`, value: `model:${id}` };
      }).filter((item) => item.value !== 'model:')
      : [{ label: 'Models unavailable — refresh/update Codex in Settings', disabled: true, value: null }]),
    { sep: true },
    { label: `${mark(curE, '')}Reasoning: default`, value: 'effort:' },
    ...(reasoningLevels.length
      ? reasoningLevels.map((e) => ({ label: `${mark(curE, e)}Reasoning: ${e}`, value: `effort:${e}` }))
      : [{ label: 'Reasoning levels unavailable for selected model', disabled: true, value: null }]),
    { sep: true },
    { label: `${mark(curT, '')}Speed: default`, value: 'tier:' },
    ...(serviceTiers.length
      ? serviceTiers.map((tier) => ({ label: `${mark(curT, tier.id)}Speed: ${tier.name}${tier.name !== tier.id ? ` (${tier.id})` : ''}`, value: `tier:${tier.id}` }))
      : [{ label: 'Fast mode unavailable for selected model', disabled: true, value: null }]),
  ];
  const choice = await promptMenu(chip, items);
  if (choice == null || !isCurrentPicker(proj, 'codex')) return;
  if (choice.startsWith('model:')) { const m = choice.slice(6); if (m !== curM) setModel(m); }
  else if (choice.startsWith('effort:')) { const e = choice.slice(7); if (e !== curE) setCodexEffort(e); }
  else if (choice.startsWith('tier:')) { const tier = choice.slice(5); if (tier !== curT) setCodexServiceTier(tier); }
}

async function openAcpModelMenu(proj, engine, chip) {
  const cur = proj[engineModelKey(engine)] || '';
  const mark = (value) => (cur === value ? '● ' : '   ');
  const models = await deck.engineModels(engine).catch(() => []);
  if (!isCurrentPicker(proj, engine)) return;
  const choice = await promptMenu(chip, [
    { label: `${mark('')}Default`, value: '' },
    { sep: true },
    ...(models.length
      ? models.map((m) => ({ label: `${mark(m.id)}${m.name}`, value: m.id }))
      : [{ label: 'Models appear after the session starts', disabled: true, value: null }]),
  ]);
  if (choice == null || choice === cur || !isCurrentPicker(proj, engine)) return;
  setModel(choice);
}

function isCurrentPicker(project, engine) {
  return state.activeId === project.id && projectEngine(activeProject()) === engine;
}

export function initModelPicker() {
  deck.onProjectModelChanged?.((updated) => {
    const project = state.projects.find((item) => item.id === updated.id);
    if (!project) return;
    project.model = updated.model || '';
    project.codexModel = updated.codexModel || '';
    for (const engine of ACP_ENGINES) project[engineModelKey(engine)] = updated[engineModelKey(engine)] || '';
    renderModelChip(project);
  });
  registerUiActions({
    'model:pick': async (e) => {
    // stopPropagation: otherwise this click bubbles to the global dismiss and instantly
    // closes the menu we are about to open — making selection impossible.
    e.stopPropagation();
    const chip = e.currentTarget;
    const proj = activeProject();
    if (!proj) return;
    if (projectEngine(proj) === 'codex') return openCodexModelMenu(proj, chip);
    if (ACP_ENGINES.includes(projectEngine(proj))) return openAcpModelMenu(proj, projectEngine(proj), chip);
    const cur = proj.model || '';
    const currentEffort = proj.claudeEffort || 'high';
    const mark = (selected, value) => (selected === value ? '● ' : '   ');
    // Concrete models come live from the Anthropic API (new releases appear automatically).
    let models = [];
    try { models = await deck.engineModels('claude'); } catch { models = []; }
    if (!isCurrentPicker(proj, 'claude')) return;
    const items = [
      { label: `${mark(cur, 'auto')}🤖 Auto — pick per task (Haiku classifies)`, value: 'model:auto' },
      { label: `${mark(cur, '')}Default (settings)`, value: 'model:' },
      { label: `${mark(cur, 'opusplan')}opusplan — Opus plan, Sonnet exec`, value: 'model:opusplan' },
    ];
    if (Array.isArray(models) && models.length) {
      items.push({ sep: true });
      for (const m of models) items.push({ label: `${mark(cur, m.id)}${m.name || m.id}`, value: `model:${m.id}` });
    } else {
      items.push({ sep: true }, { label: 'Concrete models unavailable — sign in/update Claude Code', disabled: true, value: null });
    }
    items.push(
      { sep: true },
      { label: `${mark(currentEffort, 'medium')}Effort: medium — routine work`, value: 'effort:medium' },
      { label: `${mark(currentEffort, 'high')}Effort: high — balanced default`, value: 'effort:high' },
      { label: `${mark(currentEffort, 'xhigh')}Effort: xhigh — hardest reasoning`, value: 'effort:xhigh' },
    );
    const choice = await promptMenu(chip, items);
    if (choice == null || !isCurrentPicker(proj, 'claude')) return;
    if (choice.startsWith('model:')) {
      const model = choice.slice(6);
      if (model !== cur) setModel(model);
    } else if (choice.startsWith('effort:')) {
      const effort = choice.slice(7);
      if (effort !== currentEffort) setClaudeEffort(effort);
    }
    },
  });
}
