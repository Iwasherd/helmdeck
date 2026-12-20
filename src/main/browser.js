import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

// MCP server that gives the agent control of the built-in Helmdeck browser.
// Actions run in the same <webview> where the user is logged in,
// so the agent works in an authenticated session without knowing any passwords.
// `send(action, params)` is the bridge to the renderer (round-trip to the webview), set in index.js.
export function createBrowserMcp({ send }) {
  return createSdkMcpServer({
    name: 'deck-browser',
    version: '1.0.0',
    instructions:
      'Control the embedded Helmdeck browser, which shares the user\'s logged-in session. '
      + 'Typical loop: browser_navigate to open a page, browser_screenshot to SEE it, '
      + 'then browser_click / browser_type to interact, browser_read to extract text. '
      + 'Prefer CSS selectors for clicks/typing; use x,y coordinates only when no selector fits. '
      + 'The user is already authenticated in this browser — do not ask for passwords.',
    tools: [
      tool('browser_navigate', 'Open a URL in the embedded browser', { url: z.string() },
        async ({ url }) => {
          const r = await send('navigate', { url });
          return { content: [{ type: 'text', text: `Opened ${r.url}\nTitle: ${r.title}` }] };
        }),

      tool('browser_screenshot', 'Take a screenshot of the current page (to visually inspect it)', {},
        async () => {
          const r = await send('screenshot', {});
          if (r.error) return { content: [{ type: 'text', text: `Screenshot failed: ${r.error}` }], isError: true };
          return {
            content: [
              { type: 'image', data: r.image, mimeType: 'image/png' },
              { type: 'text', text: `Screenshot of ${r.url}` },
            ],
          };
        }),

      tool('browser_click', 'Click an element by CSS selector, or at x,y pixel coordinates',
        { selector: z.string().optional(), x: z.number().optional(), y: z.number().optional() },
        async (a) => {
          const r = await send('click', a);
          return {
            content: [{ type: 'text', text: r.ok ? `Clicked ${a.selector || `${a.x},${a.y}`}` : `Click failed: ${r.error || 'not found'}` }],
            isError: !r.ok,
          };
        }),

      tool('browser_type', 'Type text into a field. With selector, focuses it first. Set submit=true to press Enter afterwards.',
        { text: z.string(), selector: z.string().optional(), submit: z.boolean().optional() },
        async (a) => {
          const r = await send('type', a);
          return {
            content: [{ type: 'text', text: r.ok ? 'Typed.' : `Type failed: ${r.error || ''}` }],
            isError: !r.ok,
          };
        }),

      tool('browser_read', 'Get the current URL, title and visible text of the page', {},
        async () => {
          const r = await send('read', {});
          return { content: [{ type: 'text', text: `URL: ${r.url}\nTitle: ${r.title}\n\n${(r.text || '').slice(0, 8000)}` }] };
        }),

      tool('browser_back', 'Go back in browser history', {},
        async () => { await send('back', {}); return { content: [{ type: 'text', text: 'Went back.' }] }; }),
    ],
  });
}
