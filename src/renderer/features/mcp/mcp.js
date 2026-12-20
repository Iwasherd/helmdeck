// MCP servers logic: fetch status into the store (gateway) + pure badge helper.
import deck from '../../shared/ipc/deck.js';
import { mcpStore } from './model.svelte.js';

export async function refreshServers(projectId) {
  const servers = await deck.mcpStatus(projectId);
  mcpStore.servers = servers;
  return servers;
}

// Pure: how many servers need authentication (drives the menu badge).
export function needsAuthCount(servers) {
  return servers.filter((s) => s.status === 'needs-auth').length;
}

export function reconnect(projectId, name) { return deck.mcpReconnect(projectId, name); }
export function toggle(projectId, name, enable) { return deck.mcpToggle(projectId, name, enable); }
