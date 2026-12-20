import deck from '../../shared/ipc/deck.js';
import { rootProject } from '../project-tickets/project-tickets.js';
import { mergeRequestsStore as s } from './model.svelte.js';

let listRequest = 0;
let detailRequest = 0;

function failure(result) {
  if (result?.status === 'no-auth') return `Connect ${result.host || 'GitLab'} in Review to see merge requests.`;
  if (result?.status === 'unsupported') return 'Merge requests are available for GitLab repositories only.';
  return result?.error || 'Could not load merge requests.';
}

export async function openMergeRequests(projectId) {
  const project = rootProject(projectId);
  if (!project) return;
  Object.assign(s, { open: true, dir: project.dir, projectName: project.name, state: 'opened', data: null, error: '', detail: null, busy: '' });
  await loadMergeRequests();
}

export function closeMergeRequests() {
  listRequest += 1;
  detailRequest += 1;
  s.open = false;
  s.loading = false;
  s.detail = null;
}

export async function loadMergeRequests() {
  const id = ++listRequest;
  s.loading = true;
  s.error = '';
  try {
    const result = await deck.forgeMergeRequests(s.dir, { scope: s.scope, state: s.state });
    if (id !== listRequest) return;
    if (result?.status === 'ok') s.data = result;
    else { s.data = null; s.error = failure(result); }
  } catch (error) {
    if (id === listRequest) s.error = error.message || String(error);
  } finally {
    if (id === listRequest) s.loading = false;
  }
}

export function setScope(scope) {
  if (s.scope === scope) return;
  Object.assign(s, { scope, state: 'opened', data: null });
  return loadMergeRequests();
}

export function setState(state) {
  if (s.state === state) return;
  s.state = state;
  return loadMergeRequests();
}

export function openMergeRequest(item) {
  s.detail = { item, loading: true, error: '', data: null };
  return loadMergeRequest();
}

export function closeMergeRequest() {
  detailRequest += 1;
  s.detail = null;
  s.busy = '';
}

export async function loadMergeRequest() {
  if (!s.detail) return;
  const id = ++detailRequest;
  const { ref } = s.detail.item;
  s.detail.loading = true;
  s.detail.error = '';
  try {
    const result = await deck.forgeMergeRequest(ref.dir, ref.iid);
    if (id !== detailRequest || !s.detail) return;
    if (result?.status === 'ok') s.detail.data = result;
    else s.detail.error = failure(result);
  } catch (error) {
    if (id === detailRequest && s.detail) s.detail.error = error.message || String(error);
  } finally {
    if (id === detailRequest && s.detail) s.detail.loading = false;
  }
}

// Runs a write action on the open MR, then reloads it so the new state comes from GitLab.
async function act(busy, run) {
  if (!s.detail || s.busy) return false;
  s.busy = busy;
  s.detail.error = '';
  try {
    const result = await run(s.detail.item.ref);
    if (result?.error) throw new Error(result.error);
    await loadMergeRequest();
    return true;
  } catch (error) {
    if (s.detail) s.detail.error = error.message || String(error);
    return false;
  } finally {
    s.busy = '';
  }
}

export function rerequestReview(reviewer) {
  return act(reviewer.id, (ref) => deck.forgeRerequestReview(ref.dir, ref.iid, reviewer.id));
}

export function resolveDiscussion(discussion, resolved) {
  return act(discussion.id, (ref) => deck.forgeResolve(ref.dir, { ...discussion.ref, dir: ref.dir }, resolved));
}

export const ASK_KINDS = [
  { value: 'explain', label: 'Explain', icon: 'i-lucide-lightbulb', title: 'Ask the agent why the reviewer left this comment' },
  { value: 'draft', label: 'Draft reply', icon: 'i-lucide-pen-line', title: 'Ask the agent to draft a reply without posting it' },
  { value: 'fix', label: 'Fix', icon: 'i-lucide-wrench', title: 'Ask the agent to change the code for this comment' },
  { value: 'ask', label: 'Ask in chat', icon: 'i-lucide-message-square-plus', title: 'Put this thread into the composer and write your own question' },
];
const ASK_INSTRUCTIONS = {
  explain: 'Explain this review comment: what the reviewer is asking for and why, judged against the code it refers to. Do not change code or post anything to GitLab.',
  draft: 'Draft a reply to this review thread. Check the code and the current state of the MR first. Show me the draft only: do not post it, resolve the thread or change code.',
  fix: 'Address this review comment by changing the code. Do not reply to or resolve the thread; I will do that after checking the change.',
};

// Chat prompt carrying one MR thread as context; `kind` picks the instruction ('ask' = context only).
export function discussionPrompt(kind, mr, discussion) {
  const where = discussion.file ? `${discussion.file}${discussion.line ? `:${discussion.line}` : ''}` : 'general comment';
  const notes = discussion.notes.filter((note) => !note.system).map((note) => `${note.name} (@${note.author}):\n${note.body}`).join('\n\n');
  return [
    ASK_INSTRUCTIONS[kind],
    `Merge request ${mr.num} "${mr.title}" (${mr.url}), branch ${mr.branch} → ${mr.base}. If that branch is not checked out here, read files with \`git show origin/${mr.branch}:<path>\`.`,
    `Review thread (${where}, ${discussion.resolved ? 'resolved' : 'unresolved'}):\n\n${notes}`,
  ].filter(Boolean).join('\n\n');
}

export function replyToDiscussion(discussion, body) {
  const text = String(body || '').trim();
  if (!text) return Promise.resolve(false);
  return act(discussion.id, (ref) => deck.forgeReply(ref.dir, { ...discussion.ref, dir: ref.dir }, text));
}
