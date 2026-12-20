// MCP server that lets the agent read/write the project Knowledge Base.
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { kbSearch, kbGet, kbSave, kbPatch, kbVisible, kbStats, kbBulkSave, kbWarm, kbAnonymize } from './kb.js';

const KB_GUIDE = `# Knowledge Base — how to use it

This is a persistent, hybrid-search (keyword + semantic) knowledge base for the project,
shared between you and the user. It survives across sessions. Two scopes:
- "project" (default) — knowledge about THIS project/codebase/team.
- "global" — cross-project, reusable knowledge (your personal standards, conventions).
Visible to you = global + this project.

## When to USE it
- BEFORE asking the user or re-deriving something, kb_search first — the answer may already be saved
  (decisions, conventions, gotchas, how a feature was built, team/review patterns, env setup, etc.).
- AFTER you learn something durable and reusable, kb_save it so future sessions don't redo the work.

## Collections (for scale)
Entries live in named COLLECTIONS, each a separate store. Default collection holds general
project knowledge (decisions, conventions, people profiles). Put LARGE homogeneous sets in their
OWN collection so they don't drown the default base — e.g. collection "review-cases" for thousands
of PR review cases. All tools take an optional \`collection\` (default = main base). Profiles can
reference case ids from another collection.

## Tools
- kb_info(collection?) — this guide + collections list + contents/stats. Call once to orient.
- kb_search(query, collection?, limit?) — hybrid keyword+semantic search. Returns id, title, scope, tags, snippet.
- kb_get(id, collection?) — full body of one entry.
- kb_list(collection?, tag?) — list visible entries (ids/titles/tags).
- kb_save({ title, body, tags?, type?, scope?, collection?, id? }) — create or UPDATE (pass id).
- kb_patch({ id, body, mode?, collection?, tagsAdd?, tagsRemove? }) — patch an existing entry without resending the whole body.
- kb_anonymize({ collection?, mode?, includeGlobal?, apply? }) — build anonymization patches for visible entries.
  Defaults to dry-run. Set apply=true only after reviewing the preview.
- kb_bulk_save({ collection?, scope?, items:[{title, body, tags?, type?, source?}] }) — import MANY at once.
  Use for large sets (thousands): batch ~50–200 items per call, NOT one kb_save each. Idempotent by title.
- kb_warm({ collection? }) — precompute embeddings for the whole collection after a big import.

## Large imports (e.g. thousands of review cases)
1. Put them in their OWN collection (e.g. "review-cases").
2. Insert with kb_bulk_save in batches of ~50–200 items.
3. When done, call kb_warm({collection}) ONCE to precompute embeddings (otherwise the first search is slow).

## Conventions (important)
- ONE entry per distinct thing/entity. For people use type "person" (one entry per teammate);
  for decisions use "decision"; also: "convention", "gotcha", "feature", "howto", "review-pattern".
- ALWAYS kb_search before kb_save to avoid duplicates; if a matching entry exists, UPDATE it by id.
- Titles: short and specific ("Review style — Alice", "Auth flow decision: JWT in cookie").
- tags: a few lowercase keywords for retrieval. body: concise Markdown with concrete evidence
  (MR ids, file paths, quotes, dates). Don't dump raw logs — distill.
- Save incrementally as you work; don't hold everything in context.
- Default scope "project"; use "global" only for genuinely cross-project knowledge.

## Search implementation (so you can judge if it's enough)
- HYBRID ranking: final = 0.55·semantic + 0.45·keyword.
  - keyword: weighted term matches (title×5, tags×3, body×1).
  - semantic: cosine of sentence embeddings.
- Embeddings: model **bge-small-en-v1.5** (Transformers.js / ONNX), **384-dim, L2-normalized**,
  computed LOCALLY in a separate Node process (no API key). English-tuned for retrieval. Cosine = dot product.
- **Chunk-level**: each entry's body is split into ~700-char chunks (title+tags prepended as context);
  every chunk is embedded; an entry's score = its best-matching chunk. So long entries are fully covered.
- Embeddings are computed lazily and cached on disk; editing an entry invalidates them.
- Scope of retrieval: ONLY KB entries (global + this project), top-K (default 8). It is NOT RAG over the codebase.
- If the embedder is unavailable, search silently FALLS BACK to keyword-only.

### Limitations & when it's NOT enough — and what to do
- bge-small is English-tuned: strong for English technical/review text; weaker on other languages.
  No cross-encoder re-ranking yet (planned). No query expansion.
- Retrieval is linear cosine over the collection (fine to ~100k entries; latency seconds). For much
  larger corpora a vector index (HNSW) would be needed — flag it if a collection gets huge.
- Still entry/chunk-level over KB collections — it is NOT RAG over the whole codebase. If a task needs
  full-codebase semantic search, say so and suggest a dedicated index rather than overloading the KB.
- Best practice for precision: keep entries focused (one concept/person/decision/case each), good
  titles + tags, concrete evidence; put big homogeneous sets in their own collection.`;

export function createKbMcp({ projectId }) {
  return createSdkMcpServer({
    name: 'deck-knowledge',
    version: '1.0.0',
    instructions:
      'Project knowledge base (persistent, hybrid search). Call kb_info ONCE to learn how it works and see what is '
      + 'already stored. Then kb_search before asking/re-deriving, and kb_save to persist durable reusable findings '
      + '(decisions, conventions, gotchas, team/review patterns, how features were built). Search before saving to avoid duplicates.',
    tools: [
      tool('kb_info', 'Explain how the knowledge base works and show its collections + current contents/stats. Call once to orient.',
        { collection: z.string().optional() },
        async ({ collection }) => {
          const s = kbStats(projectId, collection);
          const stats = `\n\n## Collections\n${(s.collections || []).join(', ')}\n`
            + `\n## Contents of "${s.collection}" (this project + global)\n`
            + `Total: ${s.total} (project: ${s.project}, global: ${s.global})\n`
            + `By type: ${Object.entries(s.byType).map(([t, n]) => `${t}(${n})`).join(', ') || 'none'}\n`
            + `Top tags: ${s.topTags.join(', ') || 'none'}\n`
            + `Recent:\n${s.recent.map((r) => `  - ${r}`).join('\n') || '  (empty)'}`;
          return { content: [{ type: 'text', text: KB_GUIDE + stats }] };
        }),

      tool('kb_search', 'Search a knowledge-base collection (global + this project) — hybrid keyword + semantic. Returns matching entries with snippets.',
        { query: z.string(), collection: z.string().optional(), limit: z.number().optional() },
        async ({ query, collection, limit }) => {
          const hits = await kbSearch(query, { projectId, collection, limit: limit || 8 });
          if (!hits.length) return { content: [{ type: 'text', text: `No entries match "${query}" in collection "${collection || 'default'}".` }] };
          const text = hits.map((h) => `• [${h.id}] ${h.title}  (${h.scope}${h.tags?.length ? ', ' + h.tags.join(', ') : ''})\n  ${h.snippet}`).join('\n\n');
          return { content: [{ type: 'text', text }] };
        }),

      tool('kb_get', 'Get the full body of a knowledge-base entry by id (optionally specify its collection).',
        { id: z.string(), collection: z.string().optional() },
        async ({ id, collection }) => {
          const e = kbGet(id, collection);
          if (!e) return { content: [{ type: 'text', text: `No KB entry ${id}.` }], isError: true };
          return { content: [{ type: 'text', text: `# ${e.title}\ncollection: ${e.collection} · scope: ${e.scope} · type: ${e.type} · tags: ${(e.tags || []).join(', ')}\n\n${e.body}` }] };
        }),

      tool('kb_list', 'List entries (titles, ids, tags) in a collection visible in this project.',
        { collection: z.string().optional(), tag: z.string().optional() },
        async ({ collection, tag }) => {
          let entries = kbVisible(projectId, collection);
          if (tag) entries = entries.filter((e) => (e.tags || []).includes(tag));
          if (!entries.length) return { content: [{ type: 'text', text: `Collection "${collection || 'default'}" is empty.` }] };
          const text = entries.slice(0, 500).map((e) => `[${e.id}] ${e.title}  (${e.scope}${e.tags?.length ? ', ' + e.tags.join(', ') : ''})`).join('\n');
          return { content: [{ type: 'text', text: text + (entries.length > 500 ? `\n… +${entries.length - 500} more` : '') }] };
        }),

      tool('kb_save', 'Save (or update with id) a knowledge-base entry. Use a "collection" to keep large sets (e.g. "review-cases") separate from the default base.',
        {
          title: z.string(),
          body: z.string(),
          tags: z.array(z.string()).optional(),
          type: z.string().optional(),
          scope: z.enum(['project', 'global']).optional(),
          collection: z.string().optional(),
          id: z.string().optional(),
        },
        async ({ title, body, tags, type, scope, collection, id }) => {
          const e = kbSave({ title, body, tags, type, scope: scope || 'project', collection, projectId, id });
          return { content: [{ type: 'text', text: `Saved [${e.id}] "${e.title}" (${e.scope}, collection: ${e.collection}).` }] };
        }),

      tool('kb_patch', 'Patch an existing knowledge-base entry without resending the full body. Default mode appends Markdown; use prepend or replace when needed.',
        {
          id: z.string(),
          body: z.string(),
          mode: z.enum(['append', 'prepend', 'replace']).optional(),
          collection: z.string().optional(),
          tagsAdd: z.array(z.string()).optional(),
          tagsRemove: z.array(z.string()).optional(),
        },
        async ({ id, body, mode, collection, tagsAdd, tagsRemove }) => {
          const e = kbPatch({ id, body, mode: mode || 'append', collection, tagsAdd, tagsRemove, projectId });
          if (!e) return { content: [{ type: 'text', text: `No KB entry ${id}.` }], isError: true };
          return { content: [{ type: 'text', text: `Patched [${e.id}] "${e.title}" (${e.scope}, collection: ${e.collection}).` }] };
        }),

      tool('kb_anonymize', 'Build anonymization patches for this project KB. Dry-run by default; set apply=true to rewrite entries and invalidate embeddings after reviewing the preview.',
        {
          collection: z.string().optional(),
          mode: z.enum(['team', 'public']).optional(),
          includeGlobal: z.boolean().optional(),
          apply: z.boolean().optional(),
        },
        async ({ collection, mode, includeGlobal, apply }) => {
          const r = kbAnonymize({ projectId, collection, mode: mode || 'team', includeGlobal: !!includeGlobal, apply: !!apply });
          const preview = r.preview.map((p) => `- [${p.collection}/${p.id}] ${p.fields.join(', ')}\n  ${p.titleBefore}\n  → ${p.titleAfter}`).join('\n');
          return { content: [{ type: 'text', text: `${r.apply ? 'Applied' : 'Previewed'} anonymization patches: ${r.changed}/${r.scanned} entries (${r.mode}).\nReplacements: ${JSON.stringify(r.replacements)}\n${preview || 'No changes.'}` }] };
        }),

      tool('kb_bulk_save', 'Save MANY entries at once (one disk write). Use this for large imports (e.g. thousands of review cases) — call in batches of ~50-200 items instead of one kb_save per item. Idempotent by title within the collection (re-runs update, not duplicate). Call kb_warm afterwards.',
        {
          collection: z.string().optional(),
          scope: z.enum(['project', 'global']).optional(),
          items: z.array(z.object({
            title: z.string(),
            body: z.string(),
            tags: z.array(z.string()).optional(),
            type: z.string().optional(),
            source: z.string().optional(),
          })),
        },
        async ({ collection, scope, items }) => {
          const r = kbBulkSave(items, { collection, scope: scope || 'project', projectId });
          return { content: [{ type: 'text', text: `Bulk saved to "${collection || 'default'}": +${r.created} new, ${r.updated} updated. Collection now ${r.total} entries. Run kb_warm when done importing.` }] };
        }),

      tool('kb_warm', 'Precompute embeddings for a whole collection (batched) so semantic search is fast. Call once after a big import. May take a while for thousands of entries.',
        { collection: z.string().optional() },
        async ({ collection }) => {
          const r = await kbWarm(projectId, collection);
          return { content: [{ type: 'text', text: r.ok ? `Warmed embeddings: ${r.warmed}/${r.total} entries in "${collection || 'default'}".` : `Could not warm (${r.reason || 'error'}). Keyword search still works.` }] };
        }),
    ],
  });
}
