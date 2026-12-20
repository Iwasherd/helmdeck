// Helmdeck capabilities exposed to the Codex engine as app-server dynamic tools (declared in
// thread/start.dynamicTools; invoked via the item/tool/call server request). Mirrors the
// Claude-side MCP servers (knowledge base + embedded browser) so Codex reaches parity.
// Each tool: { name, description, inputSchema (JSON Schema), run(args, projectId) -> string
// | { text?, image?(base64 png), error? } }.
import { kbSearch, kbGet, kbSave, kbPatch, kbVisible, kbStats, kbAnonymize } from './kb.js';
import {
  getReview, postReply, resolveThread, createPR, updatePR, branchStatus, fetchOrigin, pushOriginBranch,
  listPipelineDefinitions, listPipelines, getPipeline, runPipeline, retryPipeline, cancelPipeline,
  listPipelineJobs, getPipelineJobLog, listPipelineArtifacts, downloadPipelineArtifact,
} from './forge.js';

const obj = (properties, required = []) => ({ type: 'object', properties, required });
const anyRef = { type: 'object', additionalProperties: true };

export function buildCodexDynamicTools({ rootProjectId, browserSend, projectDir, projectById, debugManager, debugToolchain } = {}) {
  const scope = (projectId) => (rootProjectId ? rootProjectId(projectId) : projectId);
  const dirOf = (projectId, explicitDir) => explicitDir || projectDir?.(projectId) || '.';
  const projectOf = (projectId, explicitDir) => {
    const p = projectById?.(projectId);
    if (p && !explicitDir) return p;
    return { id: projectId, dir: dirOf(projectId, explicitDir), name: p?.name || '' };
  };

  const kb = [
    {
      name: 'kb_search',
      description: 'Search the project knowledge base (global + this project) — hybrid keyword + semantic. Use BEFORE re-deriving something.',
      inputSchema: obj({ query: { type: 'string' }, collection: { type: 'string' }, limit: { type: 'number' } }, ['query']),
      run: async (a, pid) => {
        const hits = await kbSearch(a.query, { projectId: scope(pid), collection: a.collection, limit: a.limit || 8 });
        if (!hits.length) return `No entries match "${a.query}".`;
        return hits.map((h) => `• [${h.id}] ${h.title} (${h.scope}${h.tags?.length ? ', ' + h.tags.join(', ') : ''})\n  ${h.snippet}`).join('\n\n');
      },
    },
    {
      name: 'kb_get',
      description: 'Get the full body of a knowledge-base entry by id.',
      inputSchema: obj({ id: { type: 'string' }, collection: { type: 'string' } }, ['id']),
      run: async (a) => {
        const e = kbGet(a.id, a.collection);
        if (!e) return { text: `No KB entry ${a.id}.`, error: true };
        return `# ${e.title}\nscope: ${e.scope} · type: ${e.type} · tags: ${(e.tags || []).join(', ')}\n\n${e.body}`;
      },
    },
    {
      name: 'kb_list',
      description: 'List entries (ids, titles, tags) in a collection visible in this project.',
      inputSchema: obj({ collection: { type: 'string' }, tag: { type: 'string' } }),
      run: async (a, pid) => {
        let entries = kbVisible(scope(pid), a.collection);
        if (a.tag) entries = entries.filter((e) => (e.tags || []).includes(a.tag));
        if (!entries.length) return `Collection "${a.collection || 'default'}" is empty.`;
        return entries.slice(0, 500).map((e) => `[${e.id}] ${e.title} (${e.scope})`).join('\n');
      },
    },
    {
      name: 'kb_save',
      description: 'Save (or update with id) a durable knowledge-base entry. Search first to avoid duplicates.',
      inputSchema: obj({
        title: { type: 'string' }, body: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } }, type: { type: 'string' },
        scope: { type: 'string', enum: ['project', 'global'] }, collection: { type: 'string' }, id: { type: 'string' },
      }, ['title', 'body']),
      run: async (a, pid) => {
        const e = kbSave({ ...a, scope: a.scope || 'project', projectId: scope(pid) });
        return `Saved [${e.id}] "${e.title}" (${e.scope}, collection: ${e.collection}).`;
      },
    },
    {
      name: 'kb_patch',
      description: 'Patch an existing durable knowledge-base entry without resending the whole body. Default mode appends Markdown.',
      inputSchema: obj({
        id: { type: 'string' }, body: { type: 'string' },
        mode: { type: 'string', enum: ['append', 'prepend', 'replace'] },
        collection: { type: 'string' },
        tagsAdd: { type: 'array', items: { type: 'string' } },
        tagsRemove: { type: 'array', items: { type: 'string' } },
      }, ['id', 'body']),
      run: async (a, pid) => {
        const e = kbPatch({ ...a, mode: a.mode || 'append', projectId: scope(pid) });
        if (!e) return { text: `No KB entry ${a.id}.`, error: true };
        return `Patched [${e.id}] "${e.title}" (${e.scope}, collection: ${e.collection}).`;
      },
    },
    {
      name: 'kb_info',
      description: 'Show the knowledge base collections + current contents/stats. Call once to orient.',
      inputSchema: obj({ collection: { type: 'string' } }),
      run: async (a, pid) => {
        const s = kbStats(scope(pid), a.collection);
        return `Collections: ${(s.collections || []).join(', ')}\nContents of "${s.collection}": total ${s.total} (project ${s.project}, global ${s.global})\nTop tags: ${(s.topTags || []).join(', ') || 'none'}`;
      },
    },
    {
      name: 'kb_anonymize',
      description: 'Build anonymization patches for project KB entries. Dry-run by default; set apply=true only after reviewing the preview.',
      inputSchema: obj({
        collection: { type: 'string' },
        mode: { type: 'string', enum: ['team', 'public'] },
        includeGlobal: { type: 'boolean' },
        apply: { type: 'boolean' },
      }),
      run: async (a, pid) => {
        const r = kbAnonymize({
          projectId: scope(pid),
          collection: a.collection,
          mode: a.mode || 'team',
          includeGlobal: !!a.includeGlobal,
          apply: !!a.apply,
        });
        const preview = (r.preview || []).map((p) => `- [${p.collection}/${p.id}] ${p.fields.join(', ')}\n  ${p.titleBefore}\n  → ${p.titleAfter}`).join('\n');
        return `${r.apply ? 'Applied' : 'Previewed'} anonymization patches: ${r.changed}/${r.scanned} entries (${r.mode}).\nReplacements: ${JSON.stringify(r.replacements)}\n${preview || 'No changes.'}`;
      },
    },
  ];

  const forge = [
    {
      name: 'forge_list_prs',
      description: 'List open GitHub PRs / GitLab MRs for the current checkout. Shows ref, title, source/base branch and state. Pass dir for a sibling repo.',
      inputSchema: obj({ dir: { type: 'string' } }),
      run: async (a, pid) => {
        const r = await getReview(dirOf(pid, a.dir));
        const prs = r.prs || [];
        if (!prs.length) return `No open PRs/MRs (${r.status}${r.error ? ': ' + r.error : ''}).`;
        return prs.map((p) => `- ${p.num}${p.draft ? ' (draft)' : ''} ${p.title}\n  ${p.branch} -> ${p.base}  ref=${JSON.stringify(p.ref)}`).join('\n');
      },
    },
    {
      name: 'forge_list_threads',
      description: 'List review threads (file, line, status, comments, ref) of a GitHub PR / GitLab MR. Pass pr ({number} or {iid}) or dir when needed.',
      inputSchema: obj({ dir: { type: 'string' }, pr: anyRef }),
      run: async (a, pid) => {
        const r = await getReview(dirOf(pid, a.dir), a.pr);
        if (r.status !== 'ok') return `No review threads (${r.status}${r.error ? ': ' + r.error : ''}).`;
        const blocks = r.threads.map((t) =>
          `- [${t.status}] ${t.file}:${t.line}  ref=${JSON.stringify(t.ref)}\n  ${t.comments.map((c) => `${c.name}: ${c.text}`).join('\n  ')}`);
        return `${r.meta.title}\n${r.meta.branch} -> ${r.meta.base}  pr=${JSON.stringify(r.meta.pr)}\n\n${blocks.join('\n\n') || 'No threads.'}`;
      },
    },
    {
      name: 'forge_reply',
      description: 'Post a reply in a review thread. Pass the exact ref returned by forge_list_threads.',
      inputSchema: obj({ dir: { type: 'string' }, ref: anyRef, body: { type: 'string' } }, ['ref', 'body']),
      run: async (a, pid) => {
        await postReply(dirOf(pid, a.dir), a.ref, a.body);
        return 'Replied.';
      },
    },
    {
      name: 'forge_resolve',
      description: 'Resolve or reopen a review thread. Pass the exact ref returned by forge_list_threads.',
      inputSchema: obj({ dir: { type: 'string' }, ref: anyRef, resolved: { type: 'boolean' } }, ['ref']),
      run: async (a, pid) => {
        await resolveThread(dirOf(pid, a.dir), a.ref, a.resolved !== false);
        return a.resolved === false ? 'Reopened.' : 'Resolved.';
      },
    },
    {
      name: 'forge_create_pr',
      description: 'Create a GitHub PR / GitLab MR for a checkout. head defaults to the current branch; base is required.',
      inputSchema: obj({
        dir: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' },
        base: { type: 'string' }, head: { type: 'string' },
      }, ['title', 'base']),
      run: async (a, pid) => {
        const r = await createPR(dirOf(pid, a.dir), { title: a.title, body: a.body, base: a.base, head: a.head });
        return `Created ${r.number ? '#' + r.number : '!' + r.iid}: ${r.url}`;
      },
    },
    {
      name: 'forge_update_pr',
      description: 'Edit a GitHub PR / GitLab MR: change title/body, switch base branch, close or reopen. Pass ref from forge_list_prs.',
      inputSchema: obj({
        dir: { type: 'string' }, ref: anyRef, title: { type: 'string' }, body: { type: 'string' },
        base: { type: 'string' }, state: { type: 'string', enum: ['open', 'closed'] },
      }, ['ref']),
      run: async (a, pid) => {
        const r = await updatePR(dirOf(pid, a.dir), a.ref, { title: a.title, body: a.body, base: a.base, state: a.state });
        return `Updated: ${r.url}`;
      },
    },
    {
      name: 'forge_branch_status',
      description: 'Show local branches and origin branches for the current checkout, including ahead/behind when available.',
      inputSchema: obj({ dir: { type: 'string' }, remote: { type: 'string' } }),
      run: async (a, pid) => {
        const r = await branchStatus(dirOf(pid, a.dir), a.remote || 'origin');
        const locals = r.local.map((b) => `- ${b.name}${b.name === r.current ? ' *current*' : ''} ${b.origin ? `↔ ${b.origin}` : '(no origin)'} ${b.sync}${b.ahead || b.behind ? ` +${b.ahead || 0}/-${b.behind || 0}` : ''}`).join('\n') || 'No local branches.';
        const remotes = r.origin.map((b) => `- ${r.remote}/${b.name}`).join('\n') || 'No origin branches.';
        return `Current: ${r.current || '(unknown)'}\n\nLocal:\n${locals}\n\nOrigin:\n${remotes}`;
      },
    },
    {
      name: 'forge_fetch_origin',
      description: 'Fetch branches from origin for a checkout. Defaults to `git fetch --prune origin`.',
      inputSchema: obj({ dir: { type: 'string' }, remote: { type: 'string' }, prune: { type: 'boolean' } }),
      run: async (a, pid) => {
        const r = await fetchOrigin(dirOf(pid, a.dir), { remote: a.remote || 'origin', prune: a.prune !== false });
        return r.out || `Fetched ${r.remote}.`;
      },
    },
    {
      name: 'forge_push_origin',
      description: 'Push a local branch to origin. Defaults to current branch and sets upstream (`git push -u origin <branch>`).',
      inputSchema: obj({ dir: { type: 'string' }, branch: { type: 'string' }, remote: { type: 'string' }, setUpstream: { type: 'boolean' }, forceWithLease: { type: 'boolean' } }),
      run: async (a, pid) => {
        const r = await pushOriginBranch(dirOf(pid, a.dir), { branch: a.branch, remote: a.remote || 'origin', setUpstream: a.setUpstream !== false, forceWithLease: !!a.forceWithLease });
        return r.out || `Pushed ${r.branch} to ${r.remote}.`;
      },
    },
    {
      name: 'forge_list_pipeline_definitions',
      description: 'List runnable pipeline definitions/workflows. GitHub returns Actions workflows; GitLab returns a note because pipelines are defined by .gitlab-ci.yml.',
      inputSchema: obj({ dir: { type: 'string' } }),
      run: async (a, pid) => {
        const r = await listPipelineDefinitions(dirOf(pid, a.dir));
        const lines = (r.definitions || []).map((w) => `- ${w.name} (${w.path || w.id}) ${w.state || ''} ref=${JSON.stringify(w.ref)}`);
        return lines.length ? lines.join('\n') : (r.note || 'No pipeline definitions found.');
      },
    },
    {
      name: 'forge_list_pipelines',
      description: 'List recent GitHub Actions workflow runs or GitLab pipelines. Use returned ref with other pipeline tools.',
      inputSchema: obj({ dir: { type: 'string' }, ref: { type: 'string' }, status: { type: 'string' }, limit: { type: 'number' } }),
      run: async (a, pid) => {
        const r = await listPipelines(dirOf(pid, a.dir), { ref: a.ref, status: a.status, limit: a.limit });
        return (r.pipelines || []).map((p) =>
          `- ${p.id} [${p.status}${p.conclusion && p.conclusion !== p.status ? '/' + p.conclusion : ''}] ${p.title}\n  ${p.refName} ${p.url}\n  ref=${JSON.stringify(p.ref)}`).join('\n') || 'No pipelines.';
      },
    },
    {
      name: 'forge_get_pipeline',
      description: 'Get one pipeline/run plus its jobs. Pass ref from forge_list_pipelines.',
      inputSchema: obj({ dir: { type: 'string' }, ref: anyRef }, ['ref']),
      run: async (a, pid) => {
        const r = await getPipeline(dirOf(pid, a.dir), a.ref);
        const p = r.pipeline;
        const jobs = (r.jobs || []).map((j) => `- ${j.id} [${j.status}${j.conclusion && j.conclusion !== j.status ? '/' + j.conclusion : ''}] ${j.name} ref=${JSON.stringify(j.ref)}`).join('\n');
        return `${p.id} [${p.status}${p.conclusion && p.conclusion !== p.status ? '/' + p.conclusion : ''}] ${p.title}\n${p.url}\n\nJobs:\n${jobs || 'No jobs.'}`;
      },
    },
    {
      name: 'forge_run_pipeline',
      description: 'Trigger a pipeline. GitHub requires workflow id/path and ref; GitLab creates a pipeline for ref. inputs/variables are string maps.',
      inputSchema: obj({ dir: { type: 'string' }, workflow: { type: 'string' }, ref: { type: 'string' }, inputs: anyRef, variables: anyRef }),
      run: async (a, pid) => {
        const r = await runPipeline(dirOf(pid, a.dir), { workflow: a.workflow, ref: a.ref, inputs: a.inputs, variables: a.variables });
        return r.pipeline ? `Started: ${r.pipeline.url}\nref=${JSON.stringify(r.pipeline.ref)}` : r.message;
      },
    },
    {
      name: 'forge_retry_pipeline',
      description: 'Retry/rerun a GitHub Actions run or GitLab pipeline. Pass ref from forge_list_pipelines.',
      inputSchema: obj({ dir: { type: 'string' }, ref: anyRef, failedOnly: { type: 'boolean' } }, ['ref']),
      run: async (a, pid) => {
        const r = await retryPipeline(dirOf(pid, a.dir), a.ref, { failedOnly: !!a.failedOnly });
        return r.pipeline ? `Retried: ${r.pipeline.url}` : r.message;
      },
    },
    {
      name: 'forge_cancel_pipeline',
      description: 'Cancel a GitHub Actions run or GitLab pipeline. Pass ref from forge_list_pipelines.',
      inputSchema: obj({ dir: { type: 'string' }, ref: anyRef }, ['ref']),
      run: async (a, pid) => {
        const r = await cancelPipeline(dirOf(pid, a.dir), a.ref);
        return r.pipeline ? `Cancel requested: ${r.pipeline.url}` : r.message;
      },
    },
    {
      name: 'forge_list_pipeline_jobs',
      description: 'List jobs for a pipeline/run. Pass ref from forge_list_pipelines.',
      inputSchema: obj({ dir: { type: 'string' }, ref: anyRef }, ['ref']),
      run: async (a, pid) => {
        const r = await listPipelineJobs(dirOf(pid, a.dir), a.ref);
        return (r.jobs || []).map((j) =>
          `- ${j.id} [${j.status}${j.conclusion && j.conclusion !== j.status ? '/' + j.conclusion : ''}] ${j.name}\n  ${j.url || ''}\n  ref=${JSON.stringify(j.ref)}`).join('\n') || 'No jobs.';
      },
    },
    {
      name: 'forge_get_job_log',
      description: 'Read the tail of a pipeline job log/trace. Pass ref from forge_list_pipeline_jobs.',
      inputSchema: obj({ dir: { type: 'string' }, ref: anyRef, maxChars: { type: 'number' } }, ['ref']),
      run: async (a, pid) => {
        const r = await getPipelineJobLog(dirOf(pid, a.dir), a.ref, { maxChars: a.maxChars });
        return `${r.truncated ? '(truncated)\n' : ''}${r.text || ''}`;
      },
    },
    {
      name: 'forge_list_artifacts',
      description: 'List downloadable artifacts for a pipeline/run. Pass ref from forge_list_pipelines.',
      inputSchema: obj({ dir: { type: 'string' }, ref: anyRef }, ['ref']),
      run: async (a, pid) => {
        const r = await listPipelineArtifacts(dirOf(pid, a.dir), a.ref);
        return (r.artifacts || []).map((artifact) =>
          `- ${artifact.name} ${artifact.size ? `(${artifact.size} bytes)` : ''}${artifact.expired ? ' expired' : ''}\n  ref=${JSON.stringify(artifact.ref)}`).join('\n') || 'No artifacts.';
      },
    },
    {
      name: 'forge_download_artifact',
      description: 'Download a GitHub Actions artifact or GitLab job artifacts zip. Pass ref from forge_list_artifacts. outDir defaults to ~/Downloads/Helmdeck Artifacts.',
      inputSchema: obj({ dir: { type: 'string' }, ref: anyRef, outDir: { type: 'string' } }, ['ref']),
      run: async (a, pid) => {
        const r = await downloadPipelineArtifact(dirOf(pid, a.dir), a.ref, { outDir: a.outDir });
        return `Downloaded ${r.bytes} bytes → ${r.path}`;
      },
    },
  ];

  const debug = !debugManager ? [] : [
    {
      name: 'debug_toolchain_status',
      description: 'Show debugger dependencies and managed Helmdeck tool paths: go, dlv, node, bun.',
      inputSchema: obj({}),
      run: async () => JSON.stringify(await debugToolchain?.status?.() || { error: 'debug toolchain is not configured' }, null, 2),
    },
    {
      name: 'debug_toolchain_install',
      description: 'Install a managed debugger dependency into Helmdeck userData tools directory. Currently supports tool="dlv". Requires Go toolchain in PATH.',
      inputSchema: obj({ tool: { type: 'string', enum: ['dlv'] } }, ['tool']),
      run: async (a) => {
        if (!debugToolchain?.install) return { text: 'debug toolchain is not configured', error: true };
        return JSON.stringify(await debugToolchain.install(a.tool), null, 2);
      },
    },
    {
      name: 'debug_discover',
      description: 'Discover runnable debug targets from package.json scripts and Go main entry points. Use before launching a debugger.',
      inputSchema: obj({ dir: { type: 'string' } }),
      run: async (a, pid) => JSON.stringify(debugManager.discoverTargets(projectOf(pid, a.dir)), null, 2),
    },
    {
      name: 'debug_list_sources',
      description: 'List source files that can be used for breakpoints. Optional targetId prioritizes the selected service/microservice.',
      inputSchema: obj({ dir: { type: 'string' }, targetId: { type: 'string' }, query: { type: 'string' }, limit: { type: 'number' } }),
      run: async (a, pid) => JSON.stringify(debugManager.sourceFiles(projectOf(pid, a.dir), { targetId: a.targetId, query: a.query, limit: a.limit || 300 }), null, 2),
    },
    {
      name: 'debug_launch',
      description: 'Launch a debug target by id from debug_discover. Node/Bun use inspector; Go uses Delve DAP. Pending breakpoints are applied before continue.',
      inputSchema: obj({
        dir: { type: 'string' },
        targetId: { type: 'string' },
        port: { type: 'number' },
        env: anyRef,
        args: { type: 'array', items: { type: 'string' } },
        stopOnEntry: { type: 'boolean' },
      }, ['targetId']),
      run: async (a, pid) => {
        const project = projectOf(pid, a.dir);
        const target = (debugManager.discoverTargets(project).targets || []).find((t) => t.id === a.targetId);
        if (!target) return { text: `No debug target "${a.targetId}". Run debug_discover first.`, error: true };
        const snap = await debugManager.launch(project, target, { port: a.port, env: a.env, args: a.args, stopOnEntry: a.stopOnEntry });
        return JSON.stringify(compactDebugSnapshot(snap), null, 2);
      },
    },
    {
      name: 'debug_snapshot',
      description: 'Read current debugger state including breakpoints and latest paused hit with stack/scopes/locals.',
      inputSchema: obj({}),
      run: async (_a, pid) => JSON.stringify(compactDebugSnapshot(debugManager.snapshot(pid)), null, 2),
    },
    {
      name: 'debug_set_breakpoint',
      description: 'Set a breakpoint. Works before launch as a pending project breakpoint, or applies immediately in an active debug session. Use absolute or project-relative file path and 1-based line.',
      inputSchema: obj({ file: { type: 'string' }, line: { type: 'number' } }, ['file', 'line']),
      run: async (a, pid) => {
        const project = projectOf(pid);
        return JSON.stringify(await debugManager.setBreakpoint(project, a.file, a.line), null, 2);
      },
    },
    {
      name: 'debug_remove_breakpoint',
      description: 'Remove a breakpoint by id from debug_snapshot/debug_set_breakpoint.',
      inputSchema: obj({ breakpointId: { type: 'string' } }, ['breakpointId']),
      run: async (a, pid) => {
        const project = projectOf(pid);
        return JSON.stringify(await debugManager.removeBreakpoint(project, a.breakpointId), null, 2);
      },
    },
    ...['continue', 'pause', 'step_over', 'step_into', 'step_out'].map((name) => {
      const cmd = ({ continue: 'continue', pause: 'pause', step_over: 'stepOver', step_into: 'stepInto', step_out: 'stepOut' })[name];
      return {
        name: `debug_${name}`,
        description: `Debugger ${name.replace('_', ' ')}. Returns updated snapshot; inspect latestHit for stack and locals.`,
        inputSchema: obj({}),
        run: async (_a, pid) => {
          const session = debugManager.get(pid);
          if (!session) return { text: 'No active debug session.', error: true };
          await session.command(cmd);
          return JSON.stringify(compactDebugSnapshot(session.snapshot()), null, 2);
        },
      };
    }),
    {
      name: 'debug_stop',
      description: 'Stop the active debug session and terminate the debuggee when supported.',
      inputSchema: obj({}),
      run: async (_a, pid) => JSON.stringify(await debugManager.stop(pid), null, 2),
    },
  ];

  if (!browserSend) return [...kb, ...forge, ...debug];

  const browser = [
    {
      name: 'browser_navigate',
      description: 'Open a URL in the embedded Helmdeck browser (shares the user\'s logged-in session).',
      inputSchema: obj({ url: { type: 'string' } }, ['url']),
      run: async (a) => { const r = await browserSend('navigate', { url: a.url }); return `Opened ${r.url}\nTitle: ${r.title}`; },
    },
    {
      name: 'browser_screenshot',
      description: 'Take a screenshot of the current page to visually inspect it.',
      inputSchema: obj({}),
      run: async () => {
        const r = await browserSend('screenshot', {});
        if (r.error) return { text: `Screenshot failed: ${r.error}`, error: true };
        return { image: r.image, text: `Screenshot of ${r.url}` };
      },
    },
    {
      name: 'browser_click',
      description: 'Click an element by CSS selector, or at x,y pixel coordinates.',
      inputSchema: obj({ selector: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } }),
      run: async (a) => { const r = await browserSend('click', a); return r.ok ? `Clicked ${a.selector || `${a.x},${a.y}`}` : { text: `Click failed: ${r.error || 'not found'}`, error: true }; },
    },
    {
      name: 'browser_type',
      description: 'Type text into a field (optionally focus a selector first; submit=true presses Enter).',
      inputSchema: obj({ text: { type: 'string' }, selector: { type: 'string' }, submit: { type: 'boolean' } }, ['text']),
      run: async (a) => { const r = await browserSend('type', a); return r.ok ? 'Typed.' : { text: `Type failed: ${r.error || ''}`, error: true }; },
    },
    {
      name: 'browser_read',
      description: 'Get the current URL, title and visible text of the page.',
      inputSchema: obj({}),
      run: async () => { const r = await browserSend('read', {}); return `URL: ${r.url}\nTitle: ${r.title}\n\n${(r.text || '').slice(0, 8000)}`; },
    },
    {
      name: 'browser_back',
      description: 'Go back in browser history.',
      inputSchema: obj({}),
      run: async () => { await browserSend('back', {}); return 'Went back.'; },
    },
  ];

  return [...kb, ...browser, ...forge, ...debug];
}

function compactDebugSnapshot(snapshot) {
  if (!snapshot) return null;
  return {
    id: snapshot.id,
    target: snapshot.target,
    port: snapshot.port,
    state: snapshot.state,
    breakpoints: snapshot.breakpoints || [],
    latestHit: snapshot.hits?.[0] || null,
    hitCount: snapshot.hits?.length || 0,
  };
}
