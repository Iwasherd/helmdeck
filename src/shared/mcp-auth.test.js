import { describe, expect, it } from 'vitest';
import {
  isInternalCodexAuthRecord,
  isInternalCodexBackendUrl,
  mcpAuthUrlFromStderr,
} from './mcp-auth.js';

describe('MCP auth stderr filtering', () => {
  it('rejects the internal Codex model catalog URL', () => {
    const url = 'https://chatgpt.com/backend-api/codex/models?client_version=0.146.1,';

    expect(isInternalCodexBackendUrl(url)).toBe(true);
    expect(mcpAuthUrlFromStderr(`request failed: ${url}`)).toBe('');
  });

  it('accepts real OAuth and authentication links', () => {
    expect(mcpAuthUrlFromStderr('Open https://linear.app/oauth/authorize?client_id=deck')).toBe(
      'https://linear.app/oauth/authorize?client_id=deck',
    );
    expect(mcpAuthUrlFromStderr('MCP server authentication required: https://mcp.example.com/start')).toBe(
      'https://mcp.example.com/start',
    );
  });

  it('identifies legacy model-catalog bubbles without removing normal links', () => {
    expect(isInternalCodexAuthRecord({
      kind: 'bubble',
      cls: 'info',
      text: '🔑 MCP auth link (click to open): https://chatgpt.com/backend-api/codex/models?client_version=0.146.1',
    })).toBe(true);
    expect(isInternalCodexAuthRecord({
      kind: 'bubble',
      cls: 'info',
      text: '🔑 MCP auth link (click to open): https://linear.app/oauth/authorize',
    })).toBe(false);
    expect(isInternalCodexAuthRecord({
      kind: 'bubble',
      cls: 'error',
      text: 'Request failed: https://chatgpt.com/backend-api/codex/models',
    })).toBe(false);
  });
});
