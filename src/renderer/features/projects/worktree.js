// Pure worktree-provisioning helpers (no DOM / IPC) so they can be unit-tested.

// Compose the instruction handed to the agent to bring up an isolated env for a new worktree.
// `worktree` is the manifest { label, composeProject, statePath, ... }; `rules` comes from
// the main process inspectWorktreeRules ({ config, signals, ... }).
export function buildProvisionPrompt(project, rules = {}, worktree, parent = null) {
  const lines = [
    `This is a fresh git worktree at: ${project.dir}`,
    `Set up the local environment needed to run and test this branch in isolation.`,
    '',
    parent?.dir
      ? `First, copy every .env* file from the parent checkout at ${parent.dir} into this worktree, preserving relative paths and filenames. Include root env files and nested service env files. If a target env file already exists, compare it before overwriting. Do not commit env files or secrets.`
      : `First, make sure every needed .env* file is present in this worktree. Include root env files and nested service env files. Do not commit env files or secrets.`,
    '',
  ];
  if (rules.config) {
    lines.push(
      `Follow the project's worktree setup config (.deck/worktree.json):`,
      '```json',
      JSON.stringify(rules.config, null, 2),
      '```',
      `Substitute \${DECK_WT} with "${worktree.composeProject}" and run its "setup" command.`,
    );
  } else {
    lines.push(
      `There is no .deck/worktree.json. Read AGENTS.md and/or README.md in this worktree if they exist,`,
      `then follow any local-setup / worktree / "running tests" instructions to bring up the dependencies`,
      `(e.g. database, emulator, seed data). If there are no project-specific setup rules, do the minimal`,
      `baseline setup needed for this worktree to be ready for development and tests.`,
    );
  }
  lines.push(
    '',
    `Isolation requirements (so this can be torn down cleanly later):`,
    `- Pick FREE TCP ports for every service — do not reuse default ports (other worktrees may run in parallel).`,
    `- Tag every docker resource with this label: ${worktree.label}`,
    `    • docker run … --label ${worktree.label}`,
    `    • docker compose … -p ${worktree.composeProject}   (compose adds a project label automatically)`,
    `- When everything is up and verified (tests can connect), write this JSON file (outside the repo, do NOT commit it):`,
    `    ${worktree.statePath}`,
    `    shape: { "ports": { "<service>": <port> }, "teardown": "<command that fully removes everything you started>", "services": ["<name>", …] }`,
    '',
    `Finally, report a short summary of what you started and on which ports.`,
  );
  return lines.join('\n');
}
