import { describe, expect, it } from 'vitest';
import {
  isInternalCodexAuthRecord,
  mcpAuthUrlFromStderr,
} from './mcp-auth.js';

describe('MCP auth stderr filtering', () => {
  it('rejects the internal Codex model catalog URL', () => {
    const url = 'https://chatgpt.com/backend-api/codex/models?client_version=0.146.1,';

    expect(mcpAuthUrlFromStderr(`request failed: ${url}`)).toBe('');
  });

  it('skips MCP discovery metadata in stderr and saved info bubbles', () => {
    const metadata = 'https://mcp.slack.com/.well-known/oauth-protected-resource\\';
    const login = 'https://slack.com/oauth/v2/authorize?client_id=deck';
    expect(mcpAuthUrlFromStderr(`Authentication required: ${metadata}`)).toBe('');
    expect(mcpAuthUrlFromStderr(`${metadata} Open ${login}`)).toBe(login);
    expect(mcpAuthUrlFromStderr('https://example.org/.well-known/oauth-authorization-server/mcp')).toBe('');
    const bubble = { kind: 'bubble', cls: 'info', text: `🔑 MCP auth link (click to open): ${metadata}` };
    expect(isInternalCodexAuthRecord(bubble)).toBe(true);
    expect(isInternalCodexAuthRecord({ ...bubble, cls: 'error' })).toBe(false);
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
