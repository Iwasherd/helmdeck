import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

function json(value) {
  return JSON.stringify(value, null, 2);
}

function compactSnapshot(snapshot) {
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

function targetById(debugManager, project, targetId) {
  const info = debugManager.discoverTargets(project);
  const target = (info.targets || []).find((t) => t.id === targetId);
  if (!target) throw new Error(`No debug target "${targetId}". Run debug_discover first.`);
  return target;
}

export function createDebugMcp({ project, debugManager, debugToolchain }) {
  return createSdkMcpServer({
    name: 'deck-debugger',
    version: '1.0.0',
    instructions:
      'Control Helmdeck debugger for this project. Use debug_discover first, then debug_launch a target, '
      + 'debug_set_breakpoint before continue when possible, then debug_continue/step and debug_snapshot '
      + 'to inspect call stack, source-mapped locations, scopes, and local variables. Node/Bun use inspector/CDP; Go uses Delve DAP.',
    tools: [
      tool('debug_toolchain_status', 'Show debugger dependencies and managed Helmdeck tool paths: go, dlv, node, bun.',
        {},
        async () => {
          const status = await debugToolchain?.status?.();
          return { content: [{ type: 'text', text: json(status || { error: 'debug toolchain is not configured' }) }] };
        }),

      tool('debug_toolchain_install', 'Install a managed debugger dependency into Helmdeck userData tools directory. Currently supports tool="dlv". Requires Go toolchain in PATH.',
        { tool: z.enum(['dlv']) },
        async ({ tool }) => {
          if (!debugToolchain?.install) return { content: [{ type: 'text', text: 'debug toolchain is not configured' }], isError: true };
          const status = await debugToolchain.install(tool);
          return { content: [{ type: 'text', text: json(status) }] };
        }),

      tool('debug_discover', 'Discover runnable debug targets from package.json scripts and Go main entry points.',
        {},
        async () => {
          const r = debugManager.discoverTargets(project);
          return { content: [{ type: 'text', text: json(r) }] };
        }),

      tool('debug_list_sources', 'List source files that can be used for breakpoints. Optional targetId prioritizes the selected service/microservice.',
        { targetId: z.string().optional(), query: z.string().optional(), limit: z.number().optional() },
        async ({ targetId, query, limit }) => {
          const files = debugManager.sourceFiles(project, { targetId, query, limit: limit || 300 });
          return { content: [{ type: 'text', text: json(files) }] };
        }),

      tool('debug_launch', 'Launch a debug target by id. Target id comes from debug_discover. For env, autoEnvFiles defaults true; shellCommand can source project env scripts.',
        {
          targetId: z.string(),
          port: z.number().optional(),
          env: z.object({
            autoEnvFiles: z.boolean().optional(),
            files: z.array(z.string()).optional(),
            shellCommand: z.string().optional(),
            inline: z.record(z.string()).optional(),
          }).optional(),
          args: z.array(z.string()).optional(),
          stopOnEntry: z.boolean().optional(),
        },
        async ({ targetId, port, env, args, stopOnEntry }) => {
          const target = targetById(debugManager, project, targetId);
          const snap = await debugManager.launch(project, target, { port, env, args, stopOnEntry });
          return { content: [{ type: 'text', text: json(compactSnapshot(snap)) }] };
        }),

      tool('debug_snapshot', 'Read current debugger state including breakpoints and latest paused hit with stack/scopes/locals.',
        {},
        async () => {
          const snap = debugManager.snapshot(project.id);
          return { content: [{ type: 'text', text: json(compactSnapshot(snap)) }] };
        }),

      tool('debug_set_breakpoint', 'Set a breakpoint. Works before launch as a pending project breakpoint, or applies immediately in an active debug session. Use absolute path or project-relative path and 1-based line.',
        { file: z.string(), line: z.number() },
        async ({ file, line }) => {
          const bp = await debugManager.setBreakpoint(project, file, line);
          return { content: [{ type: 'text', text: json(bp) }] };
        }),

      tool('debug_remove_breakpoint', 'Remove a breakpoint by id from debug_snapshot/debug_set_breakpoint.',
        { breakpointId: z.string() },
        async ({ breakpointId }) => {
          const r = await debugManager.removeBreakpoint(project, breakpointId);
          return { content: [{ type: 'text', text: json(r) }] };
        }),

      tool('debug_continue', 'Continue execution. For a fresh Go session, this also completes configuration after breakpoints are set.',
        {},
        async () => {
          const session = debugManager.get(project.id);
          if (!session) return { content: [{ type: 'text', text: 'No active debug session.' }], isError: true };
          await session.command('continue');
          return { content: [{ type: 'text', text: json(compactSnapshot(session.snapshot())) }] };
        }),

      tool('debug_pause', 'Pause execution in the active debug session.',
        {},
        async () => {
          const session = debugManager.get(project.id);
          if (!session) return { content: [{ type: 'text', text: 'No active debug session.' }], isError: true };
          await session.command('pause');
          return { content: [{ type: 'text', text: json(compactSnapshot(session.snapshot())) }] };
        }),

      tool('debug_step_over', 'Step over the next line/function call.',
        {},
        async () => {
          const session = debugManager.get(project.id);
          if (!session) return { content: [{ type: 'text', text: 'No active debug session.' }], isError: true };
          await session.command('stepOver');
          return { content: [{ type: 'text', text: json(compactSnapshot(session.snapshot())) }] };
        }),

      tool('debug_step_into', 'Step into the next function call.',
        {},
        async () => {
          const session = debugManager.get(project.id);
          if (!session) return { content: [{ type: 'text', text: 'No active debug session.' }], isError: true };
          await session.command('stepInto');
          return { content: [{ type: 'text', text: json(compactSnapshot(session.snapshot())) }] };
        }),

      tool('debug_step_out', 'Step out of the current function.',
        {},
        async () => {
          const session = debugManager.get(project.id);
          if (!session) return { content: [{ type: 'text', text: 'No active debug session.' }], isError: true };
          await session.command('stepOut');
          return { content: [{ type: 'text', text: json(compactSnapshot(session.snapshot())) }] };
        }),

      tool('debug_stop', 'Stop the active debug session and terminate the debuggee when supported.',
        {},
        async () => {
          const r = await debugManager.stop(project.id);
          return { content: [{ type: 'text', text: json(r) }] };
        }),
    ],
  });
}
