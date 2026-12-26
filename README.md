# Helmdeck

Helmdeck is a desktop workspace for AI coding agents. It runs **Claude Code**, **OpenAI Codex**, **Grok Build** and **Google Antigravity**
sessions side by side, one per project, and gives each session the tools a developer uses every
day: git, worktrees, merge requests, CI, a terminal, a browser, a debugger, and a knowledge base.

A companion mobile app ([helmdeck-mobile](https://github.com/Iwasherd/helmdeck-mobile)) connects
through an end-to-end encrypted relay, so you can follow and steer your agents from a phone.

## Features

| Area | What you get |
| --- | --- |
| Agent sessions | One Claude Code, Codex, Grok or Google AI session per project, with streaming chat, tool cards, permission prompts, model and effort picker, usage and rate-limit tracking. |
| Rich chat | Markdown, syntax highlighting, inline Mermaid diagrams, and interactive HTML widgets that run in an isolated frame. |
| Task board | The agent collects tasks with steps and a summary; the desktop and the phone app show the board, keep the history of each task, and pin the current one. The agent moves a task when its step is done. It reads the stored history of a task only when a message is about it, so the facts survive a compacted context. Buttons in a task send prepared prompts: the ones the agent offers for the step and your own. |
| Git and review | Branch picker, worktrees per task, diff viewer, semantic diff review, branch briefings. |
| Merge requests and CI | GitHub and GitLab PR/MR lists, review threads, pipelines and job logs, exposed to the agent as MCP tools. |
| Tickets | Assigned tickets from the project tracker, with one-click ticket worktrees. |
| Built-in browser | A shared, logged-in browser the agent can drive (navigate, click, read, screenshot). |
| Debugger | Breakpoints and stepping for Node, Bun and Go (CDP and Delve DAP), available to the agent. |
| Knowledge base | A per-project knowledge base with hybrid (keyword + embedding) search, plus anonymized export. |
| Secure data gateway | The agent writes SQL and log queries; Helmdeck runs them locally and returns only masked results. See [docs/secure-gateway.md](docs/secure-gateway.md). |
| Voice | Dictation on the ChatGPT subscription through Codex, on the desktop and from the phone. |
| Remote access | Pair a phone with a QR code. Traffic is end-to-end encrypted; the relay only forwards ciphertext. |
| Extensions | Load private extensions from `<userData>/extensions/<name>/index.js` without forking the app. |

## Architecture

```mermaid
flowchart LR
  subgraph Desktop["Helmdeck (Electron)"]
    R["Renderer<br/>Svelte 5 UI"] <-- "IPC (preload bridge)" --> M["Main process"]
    M --> S["Agent sessions<br/>Claude Agent SDK / Codex app-server / ACP"]
    M --> T["MCP tools<br/>browser · forge · debugger · KB · secure gateway"]
    M --> X["Extensions"]
  end
  S --> C["Claude / Codex / Grok / Google APIs"]
  M <-- "E2E-encrypted WebSocket" --> RL["Relay"]
  RL <--> P["helmdeck-mobile<br/>(Flutter)"]
```

- `src/main/` holds the Electron main process: sessions, MCP servers, git and forge integrations,
  storage, and the remote stack.
- `src/renderer/` holds the Svelte UI. [src/renderer/ARCHITECTURE.md](src/renderer/ARCHITECTURE.md)
  describes the feature-slice layout and its rules.
- `src/remote/` holds the relay server and the mobile web client.
- `src/preload/` holds the only bridge between the UI and the main process.

## Requirements

- Linux or macOS.
- Node.js 26 (LTS) and npm.
- At least one agent CLI, signed in:
  - [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude`)
  - [Codex CLI](https://github.com/openai/codex) (`codex`)
  - [Grok Build](https://docs.grok.com/build/overview) (`grok`)
  - [Google Antigravity CLI](https://antigravity.google/docs/cli) (`agy`)

  **Tools → Integrations** shows which subscriptions work, installs Grok and Antigravity, and signs you in through the browser.
- Optional: `git`, `gh` or a GitLab token for forge features, `kubectl` for the secure gateway.

## Getting started

```bash
git clone https://github.com/Iwasherd/helmdeck.git
cd helmdeck
npm install
npm start          # builds the renderer and starts the app
```

For UI development with hot reload, run `npm run dev:vite` in one terminal and
`npm run dev:app` in another.

Run the tests with `npm test`.

`bin/helmdeck` is a launcher for daily use. It loads machine-specific settings from
`<userData>/deck.env` and restarts the app after a crash.

### Linux sandbox note

The npm scripts start Electron with `--no-sandbox`. Recent Ubuntu releases block the unprivileged
user namespaces that the Chromium sandbox needs for an unpackaged Electron. Every Helmdeck window
still runs with `contextIsolation` and a sandboxed preload, and the embedded browser runs without
Node.js. If your system allows the Chromium sandbox, remove the flag.

## Data and configuration

Helmdeck stores its data in the Electron user-data directory (`~/.config/helmdeck` on Linux,
`~/Library/Application Support/helmdeck` on macOS). Set `HELMDECK_USER_DATA` to use another
directory, for example for a second profile.

| File | Purpose |
| --- | --- |
| `projects.json` | Projects and their settings. |
| `forge-auth.json` | GitHub and GitLab tokens, encrypted with the OS keychain. |
| `secure-sources.json` | Secure gateway config (no secrets). |
| `kb-anonymize.json` | Optional private names to anonymize in knowledge-base exports. |
| `extensions/` | Optional extensions. |

## Extensions

An extension is an ES module that exports `activate(host)`:

```js
export function activate(host) {
  host.log('hello from my extension');
  return {
    onAgentEvent(projectId, event) { /* react to agent events */ },
    deactivate() { /* clean up */ },
  };
}
```

`host` gives access to projects, Codex sessions and tools, the speech-to-text service, and session
handoff. See `startExtensions()` in [src/main/index.js](src/main/index.js) for the full API.

## License

[MIT](LICENSE). Bundled third-party libraries are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
