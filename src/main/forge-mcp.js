// MCP server that lets the agent read and act on PR/MR review threads using the user's stored
// token (resolved in the main process; the agent never sees the raw token). Tools default to the
// current project but accept `dir` — an absolute path to another local checkout (e.g. a sibling
// microservice) — so a change spanning repos can be reviewed across all of them.
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import {
  getReview, postReply, resolveThread, createPR, updatePR, branchStatus, fetchOrigin, pushOriginBranch,
  listPipelineDefinitions, listPipelines, getPipeline, runPipeline, retryPipeline, cancelPipeline,
  listPipelineJobs, getPipelineJobLog, listPipelineArtifacts, downloadPipelineArtifact,
} from './forge.js';

export function createForgeMcp({ project }) {
  const baseDir = project?.dir || '.';
  return createSdkMcpServer({
    name: 'deck-forge',
    version: '1.0.0',
    instructions:
      "Read and act on pull/merge request review threads for a local git checkout, using the user's stored "
      + 'token. Tools default to the current project; pass `dir` (an absolute path to another local checkout, '
      + 'e.g. a sibling microservice) to target a different repository. Typical loop: forge_list_threads → fix '
      + 'the code for a comment → forge_reply in its thread → forge_resolve. Pass the exact `ref` object from '
      + 'forge_list_threads to reply/resolve. Manage PRs/MRs with forge_list_prs (browse every open one, not '
      + 'just the current branch), forge_create_pr, and forge_update_pr (edit title/body, change base branch, '
      + 'close/reopen — pass the `ref` from forge_list_prs). Sync local/origin branches with '
      + 'forge_branch_status, forge_fetch_origin, and forge_push_origin. Inspect and control CI with '
      + 'forge_list_pipelines, forge_get_pipeline, forge_run_pipeline, forge_retry_pipeline, '
      + 'forge_cancel_pipeline, forge_list_pipeline_jobs, forge_get_job_log, forge_list_artifacts, '
      + 'and forge_download_artifact.',
    tools: [
      tool('forge_list_prs', 'List ALL open PRs/MRs of a local checkout (every branch, not just the current one) with ref, title, source/base branch and state.',
        { dir: z.string().optional() },
        async ({ dir }) => {
          const r = await getReview(dir || baseDir);
          const prs = r.prs || [];
          if (!prs.length) return { content: [{ type: 'text', text: `No open PRs/MRs (${r.status}${r.error ? ': ' + r.error : ''}).` }] };
          const lines = prs.map((p) => `- ${p.num}${p.draft ? ' (draft)' : ''} ${p.title}\n  ${p.branch} -> ${p.base}  ref=${JSON.stringify(p.ref)}`);
          return { content: [{ type: 'text', text: `${prs.length} open:\n${lines.join('\n')}` }] };
        }),
      tool('forge_list_threads', 'List review threads (file, line, status, comments, ref) of a PR/MR. Defaults to the current branch / most recent open PR; pass `pr` ({number} or {iid}) to target a specific one.',
        { dir: z.string().optional(), pr: z.object({}).passthrough().optional() },
        async ({ dir, pr }) => {
          const r = await getReview(dir || baseDir, pr);
          if (r.status !== 'ok') return { content: [{ type: 'text', text: `No review threads (${r.status}${r.error ? ': ' + r.error : ''}).` }] };
          const blocks = r.threads.map((t) =>
            `- [${t.status}] ${t.file}:${t.line}  ref=${JSON.stringify(t.ref)}\n  ${t.comments.map((c) => `${c.name}: ${c.text}`).join('\n  ')}`);
          return { content: [{ type: 'text', text: `${r.meta.title}\n${r.meta.branch} -> ${r.meta.base}  pr=${JSON.stringify(r.meta.pr)}\n\n${blocks.join('\n\n') || 'No threads.'}` }] };
        }),
      tool('forge_reply', 'Post a reply in a review thread. Pass the `ref` object returned by forge_list_threads.',
        { ref: z.object({}).passthrough(), body: z.string(), dir: z.string().optional() },
        async ({ ref, body, dir }) => {
          try { await postReply(dir || baseDir, ref, body); return { content: [{ type: 'text', text: 'Replied.' }] }; }
          catch (e) { return { content: [{ type: 'text', text: 'Reply failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_resolve', 'Resolve (or reopen) a review thread. Pass the `ref` from forge_list_threads.',
        { ref: z.object({}).passthrough(), resolved: z.boolean().optional(), dir: z.string().optional() },
        async ({ ref, resolved = true, dir }) => {
          try { await resolveThread(dir || baseDir, ref, resolved); return { content: [{ type: 'text', text: resolved ? 'Resolved.' : 'Reopened.' }] }; }
          catch (e) { return { content: [{ type: 'text', text: 'Resolve failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_create_pr', 'Open a new PR/MR for the current branch (head) against base. head defaults to the checkout\'s current branch.',
        { title: z.string(), base: z.string(), body: z.string().optional(), head: z.string().optional(), dir: z.string().optional() },
        async ({ title, base, body, head, dir }) => {
          try { const r = await createPR(dir || baseDir, { title, body, base, head }); return { content: [{ type: 'text', text: `Created ${r.number ? '#' + r.number : '!' + r.iid}: ${r.url}` }] }; }
          catch (e) { return { content: [{ type: 'text', text: 'Create failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_update_pr', 'Edit a PR/MR: change title/body, switch the base branch, or close/reopen it (state: "open"|"closed"). Pass the `ref` from forge_list_prs.',
        { ref: z.object({}).passthrough(), title: z.string().optional(), body: z.string().optional(), base: z.string().optional(),
          state: z.enum(['open', 'closed']).optional(), dir: z.string().optional() },
        async ({ ref, title, body, base, state, dir }) => {
          try { const r = await updatePR(dir || baseDir, ref, { title, body, base, state }); return { content: [{ type: 'text', text: `Updated: ${r.url}` }] }; }
          catch (e) { return { content: [{ type: 'text', text: 'Update failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_branch_status', 'Show local branches and origin branches for a checkout, including ahead/behind when available.',
        { dir: z.string().optional(), remote: z.string().optional() },
        async ({ dir, remote }) => {
          try {
            const r = await branchStatus(dir || baseDir, remote || 'origin');
            const locals = r.local.map((b) => `- ${b.name}${b.name === r.current ? ' *current*' : ''} ${b.origin ? `↔ ${b.origin}` : '(no origin)'} ${b.sync}${b.ahead || b.behind ? ` +${b.ahead || 0}/-${b.behind || 0}` : ''}`).join('\n') || 'No local branches.';
            const remotes = r.origin.map((b) => `- ${r.remote}/${b.name}`).join('\n') || 'No origin branches.';
            return { content: [{ type: 'text', text: `Current: ${r.current || '(unknown)'}\n\nLocal:\n${locals}\n\nOrigin:\n${remotes}` }] };
          } catch (e) { return { content: [{ type: 'text', text: 'Branch status failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_fetch_origin', 'Fetch branches from origin for a checkout. Defaults to `git fetch --prune origin`.',
        { dir: z.string().optional(), remote: z.string().optional(), prune: z.boolean().optional() },
        async ({ dir, remote, prune = true }) => {
          try { const r = await fetchOrigin(dir || baseDir, { remote: remote || 'origin', prune }); return { content: [{ type: 'text', text: r.out || `Fetched ${r.remote}.` }] }; }
          catch (e) { return { content: [{ type: 'text', text: 'Fetch failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_push_origin', 'Push a local branch to origin. Defaults to the current branch and sets upstream (`git push -u origin <branch>`).',
        { dir: z.string().optional(), branch: z.string().optional(), remote: z.string().optional(), setUpstream: z.boolean().optional(), forceWithLease: z.boolean().optional() },
        async ({ dir, branch, remote, setUpstream = true, forceWithLease = false }) => {
          try {
            const r = await pushOriginBranch(dir || baseDir, { branch, remote: remote || 'origin', setUpstream, forceWithLease });
            return { content: [{ type: 'text', text: r.out || `Pushed ${r.branch} to ${r.remote}.` }] };
          } catch (e) { return { content: [{ type: 'text', text: 'Push failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_list_pipeline_definitions', 'List runnable pipeline definitions/workflows. GitHub returns Actions workflows; GitLab returns a note because pipelines are defined by .gitlab-ci.yml.',
        { dir: z.string().optional() },
        async ({ dir }) => {
          try {
            const r = await listPipelineDefinitions(dir || baseDir);
            const lines = (r.definitions || []).map((w) => `- ${w.name} (${w.path || w.id}) ${w.state || ''} ref=${JSON.stringify(w.ref)}`);
            return { content: [{ type: 'text', text: lines.length ? lines.join('\n') : (r.note || 'No pipeline definitions found.') }] };
          } catch (e) { return { content: [{ type: 'text', text: 'List pipeline definitions failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_list_pipelines', 'List recent GitHub Actions workflow runs or GitLab pipelines. Use returned ref with other pipeline tools.',
        { dir: z.string().optional(), ref: z.string().optional(), status: z.string().optional(), limit: z.number().optional() },
        async ({ dir, ref, status, limit }) => {
          try {
            const r = await listPipelines(dir || baseDir, { ref, status, limit });
            const lines = (r.pipelines || []).map((p) => `- ${p.id} [${p.status}${p.conclusion && p.conclusion !== p.status ? '/' + p.conclusion : ''}] ${p.title}\n  ${p.refName} ${p.url}\n  ref=${JSON.stringify(p.ref)}`);
            return { content: [{ type: 'text', text: lines.join('\n') || 'No pipelines.' }] };
          } catch (e) { return { content: [{ type: 'text', text: 'List pipelines failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_get_pipeline', 'Get one pipeline/run plus its jobs. Pass ref from forge_list_pipelines.',
        { dir: z.string().optional(), ref: z.object({}).passthrough() },
        async ({ dir, ref }) => {
          try {
            const r = await getPipeline(dir || baseDir, ref);
            const p = r.pipeline;
            const jobs = (r.jobs || []).map((j) => `- ${j.id} [${j.status}${j.conclusion && j.conclusion !== j.status ? '/' + j.conclusion : ''}] ${j.name} ref=${JSON.stringify(j.ref)}`).join('\n');
            return { content: [{ type: 'text', text: `${p.id} [${p.status}${p.conclusion && p.conclusion !== p.status ? '/' + p.conclusion : ''}] ${p.title}\n${p.url}\n\nJobs:\n${jobs || 'No jobs.'}` }] };
          } catch (e) { return { content: [{ type: 'text', text: 'Get pipeline failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_run_pipeline', 'Trigger a pipeline. GitHub requires workflow id/path and ref; GitLab creates a pipeline for ref. inputs/variables are string maps.',
        { dir: z.string().optional(), workflow: z.string().optional(), ref: z.string().optional(), inputs: z.record(z.any()).optional(), variables: z.record(z.any()).optional() },
        async ({ dir, workflow, ref, inputs, variables }) => {
          try {
            const r = await runPipeline(dir || baseDir, { workflow, ref, inputs, variables });
            return { content: [{ type: 'text', text: r.pipeline ? `Started: ${r.pipeline.url}\nref=${JSON.stringify(r.pipeline.ref)}` : r.message }] };
          } catch (e) { return { content: [{ type: 'text', text: 'Run pipeline failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_retry_pipeline', 'Retry/rerun a GitHub Actions run or GitLab pipeline. Pass ref from forge_list_pipelines.',
        { dir: z.string().optional(), ref: z.object({}).passthrough(), failedOnly: z.boolean().optional() },
        async ({ dir, ref, failedOnly = false }) => {
          try { const r = await retryPipeline(dir || baseDir, ref, { failedOnly }); return { content: [{ type: 'text', text: r.pipeline ? `Retried: ${r.pipeline.url}` : r.message }] }; }
          catch (e) { return { content: [{ type: 'text', text: 'Retry pipeline failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_cancel_pipeline', 'Cancel a GitHub Actions run or GitLab pipeline. Pass ref from forge_list_pipelines.',
        { dir: z.string().optional(), ref: z.object({}).passthrough() },
        async ({ dir, ref }) => {
          try { const r = await cancelPipeline(dir || baseDir, ref); return { content: [{ type: 'text', text: r.pipeline ? `Cancel requested: ${r.pipeline.url}` : r.message }] }; }
          catch (e) { return { content: [{ type: 'text', text: 'Cancel pipeline failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_list_pipeline_jobs', 'List jobs for a pipeline/run. Pass ref from forge_list_pipelines.',
        { dir: z.string().optional(), ref: z.object({}).passthrough() },
        async ({ dir, ref }) => {
          try {
            const r = await listPipelineJobs(dir || baseDir, ref);
            const lines = (r.jobs || []).map((j) => `- ${j.id} [${j.status}${j.conclusion && j.conclusion !== j.status ? '/' + j.conclusion : ''}] ${j.name}\n  ${j.url || ''}\n  ref=${JSON.stringify(j.ref)}`);
            return { content: [{ type: 'text', text: lines.join('\n') || 'No jobs.' }] };
          } catch (e) { return { content: [{ type: 'text', text: 'List pipeline jobs failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_get_job_log', 'Read the tail of a pipeline job log/trace. Pass ref from forge_list_pipeline_jobs.',
        { dir: z.string().optional(), ref: z.object({}).passthrough(), maxChars: z.number().optional() },
        async ({ dir, ref, maxChars }) => {
          try {
            const r = await getPipelineJobLog(dir || baseDir, ref, { maxChars });
            return { content: [{ type: 'text', text: `${r.truncated ? '(truncated)\n' : ''}${r.text || ''}` }] };
          } catch (e) { return { content: [{ type: 'text', text: 'Get job log failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_list_artifacts', 'List downloadable artifacts for a pipeline/run. Pass ref from forge_list_pipelines.',
        { dir: z.string().optional(), ref: z.object({}).passthrough() },
        async ({ dir, ref }) => {
          try {
            const r = await listPipelineArtifacts(dir || baseDir, ref);
            const lines = (r.artifacts || []).map((a) => `- ${a.name} ${a.size ? `(${a.size} bytes)` : ''}${a.expired ? ' expired' : ''}\n  ref=${JSON.stringify(a.ref)}`);
            return { content: [{ type: 'text', text: lines.join('\n') || 'No artifacts.' }] };
          } catch (e) { return { content: [{ type: 'text', text: 'List artifacts failed: ' + e.message }], isError: true }; }
        }),
      tool('forge_download_artifact', 'Download a GitHub Actions artifact or GitLab job artifacts zip. Pass ref from forge_list_artifacts. outDir defaults to ~/Downloads/Helmdeck Artifacts.',
        { dir: z.string().optional(), ref: z.object({}).passthrough(), outDir: z.string().optional() },
        async ({ dir, ref, outDir }) => {
          try { const r = await downloadPipelineArtifact(dir || baseDir, ref, { outDir }); return { content: [{ type: 'text', text: `Downloaded ${r.bytes} bytes → ${r.path}` }] }; }
          catch (e) { return { content: [{ type: 'text', text: 'Download artifact failed: ' + e.message }], isError: true }; }
        }),
    ],
  });
}
