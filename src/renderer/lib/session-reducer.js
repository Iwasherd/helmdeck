// Pure reducer of session events (Stage B of the migration).
// Takes the flat session state `s` and an SDK event; mutates ONLY data
// (ctxTokens, tasks, model, slashCommands/tools/skills, ctxFiles, traceCapture, running)
// and returns a list of EFFECTS — intents for DOM/IPC, executed by applyEffect
// in app.js. There is no DOM/IPC here → behavior is deterministic and testable.
//
// Effects (k = kind):
//   activity{cat} streamDelta{text} gauge resetStream finalizeOrBubble{text}
//   toolCard{id,name,input} toolResult{id,isError,content} commandMenu tasks
//   chatStatus{text} persistModel{model} info{text} bubble{cls,text} busy{value}
//   saveTrace{projectId,symbol,md} refreshChanges mcpStderr{text}

import { contextWindowFor } from './context.js';
import { categoryForTool } from './activity.js';
import { usageContextTokens } from './token-usage.js';

const FILE_TOOLS = /^(Read|Edit|Write|MultiEdit|NotebookRead|NotebookEdit)$/;

export function reduceSessionEvent(s, event) {
  const fx = [];
  switch (event.type) {
    case 'stream_event': {
      if (event.parent_tool_use_id) break;
      const ev = event.event;
      if (ev && ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        fx.push({ k: 'activity', cat: 'think' }); // streaming reasoning → "thinking"
        fx.push({ k: 'streamDelta', text: ev.delta.text });
      }
      break;
    }

    case 'assistant': {
      if (event.parent_tool_use_id) break;
      // Context size ≈ input tokens of the last request (incl. cache) + output.
      const u = event.message?.usage;
      const explicitWindow = Number(event.message?.modelContextWindow || event.message?.model_context_window || u?.model_context_window || 0);
      if (explicitWindow > 1000) s.ctxWindow = explicitWindow;
      if (u) {
        const used = usageContextTokens(u);
        if (used > 0) { s.ctxTokens = used; fx.push({ k: 'gauge' }); }
      }
      const model = event.message?.model || s.model || ''; // who is answering (for the badge)
      const blocks = event.message?.content || [];
      for (const block of blocks) {
        if (block.type === 'text') {
          if (s.traceCapture && block.text) s.traceCapture.buf += `${block.text}\n\n`;
          fx.push({ k: 'finalizeOrBubble', text: block.text, model });
        } else if (block.type === 'tool_use') {
          // track files in context (for the inspector)
          const fp = block.input?.file_path;
          if (fp && FILE_TOOLS.test(block.name) && s.ctxFiles) s.ctxFiles.add(fp);
          fx.push({ k: 'resetStream' });
          fx.push({ k: 'activity', cat: categoryForTool(block.name) }); // activity by tool
          fx.push({ k: 'toolCard', id: block.id, name: block.name, input: block.input });
        }
      }
      break;
    }

    case 'user': {
      const content = event.message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block.type === 'tool_result') {
            fx.push({ k: 'toolResult', id: block.tool_use_id, isError: !!block.is_error, content: block.content });
          }
        }
      }
      break;
    }

    case 'deck:context': {
      s.ctxTokens = event.used;
      if (event.size) s.ctxWindow = event.size;
      fx.push({ k: 'gauge' });
      break;
    }

    case 'deck:remote-user': {
      if (event.text) fx.push({ k: 'bubble', cls: 'user', text: event.text });
      fx.push({ k: 'busy', value: true });
      break;
    }

    case 'result': {
      s.retryNoticed = false;
      fx.push({ k: 'busy', value: false });
      fx.push({ k: 'resetStream' });
      // save the trace report to the disk cache (per project+symbol)
      if (s.traceCapture) {
        if (s.traceCapture.buf.trim()) {
          fx.push({ k: 'saveTrace', projectId: s.traceCapture.projectId, symbol: s.traceCapture.symbol, md: s.traceCapture.buf.trim() });
        }
        s.traceCapture = null;
      }
      if (event.subtype && event.subtype !== 'success') {
        fx.push({ k: 'bubble', cls: 'error', text: `Finished with error: ${event.subtype}` });
      }
      fx.push({ k: 'queueNext' });
      fx.push({ k: 'refreshChanges' }); // agent finished its turn — may have changed files
      break;
    }

    case 'system': {
      if (event.subtype === 'init') {
        s.slashCommands = event.slash_commands || [];
        s.tools = event.tools || [];
        s.skills = event.skills || [];
        fx.push({ k: 'commandMenu' });
        if (Array.isArray(event.background_tasks)) {
          for (const t of event.background_tasks) {
            s.tasks.set(t.id, { type: t.type, status: t.status, description: t.description, command: t.command });
          }
          fx.push({ k: 'tasks' });
        }
        s.model = event.model || '';
        s.ctxWindow = contextWindowFor(s.model, event);
        fx.push({ k: 'persistModel', model: s.model });
        fx.push({ k: 'chatStatus', text: `${event.cwd} · ${event.model}` });
        fx.push({ k: 'gauge' });
        fx.push({ k: 'queueNext' });
      } else if (event.subtype === 'compact_boundary') {
        fx.push({ k: 'info', text: 'Context compacted' });
        s.ctxTokens = 0; // window freed up — will update on the next reply
        fx.push({ k: 'gauge' });
      } else if (event.subtype === 'task_started') {
        s.tasks.set(event.task_id, {
          type: event.task_type || 'task',
          status: 'running',
          description: event.description || '',
          command: event.command,
        });
        fx.push({ k: 'tasks' });
      } else if (event.subtype === 'task_updated') {
        const t = s.tasks.get(event.task_id);
        if (t) { Object.assign(t, event.patch || {}); fx.push({ k: 'tasks' }); }
      } else if (event.subtype === 'task_progress') {
        const t = s.tasks.get(event.task_id);
        if (t) { if (event.description) t.description = event.description; fx.push({ k: 'tasks' }); }
      } else if (event.subtype === 'task_notification') {
        const t = s.tasks.get(event.task_id);
        if (t) { t.status = event.status; t.outputFile = event.output_file; fx.push({ k: 'tasks' }); }
      }
      break;
    }

    case 'deck:closed': {
      s.running = false;
      fx.push({ k: 'busy', value: false });
      fx.push({ k: 'info', text: 'Session ended' });
      break;
    }

    case 'deck:retry': {
      // A transient reconnect keeps the session alive; note it once per turn.
      if (!s.retryNoticed) fx.push({ k: 'info', text: `Codex lost the model connection and is reconnecting (${event.message})` });
      s.retryNoticed = true;
      break;
    }

    case 'deck:error': {
      s.running = false;
      fx.push({ k: 'busy', value: false });
      fx.push({ k: 'bubble', cls: 'error', text: event.error });
      break;
    }

    case 'deck:stderr': {
      fx.push({ k: 'mcpStderr', text: event.text || '' });
      break;
    }
  }
  return fx;
}
