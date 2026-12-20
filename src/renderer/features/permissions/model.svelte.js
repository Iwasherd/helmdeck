// Permission mode for agent tool calls. allowAll === auto-approve every tool;
// otherwise each tool prompts inline in the chat. Drives the Session-menu perm item.
export const permStore = $state({ allowAll: false });
