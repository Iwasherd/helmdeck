const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('deck', {
  listNotifications: () => ipcRenderer.invoke('notifications:list'),
  markNotificationRead: (id) => ipcRenderer.invoke('notifications:read', id),
  clearReadNotifications: () => ipcRenderer.invoke('notifications:clearRead'),
  onNotificationsChanged: (cb) => {
    const fn = (_event, value) => cb(value);
    ipcRenderer.on('notifications:changed', fn);
    return () => ipcRenderer.off('notifications:changed', fn);
  },
  onNotificationOpen: (cb) => {
    const fn = (_event, value) => cb(value);
    ipcRenderer.on('notifications:open', fn);
    return () => ipcRenderer.off('notifications:open', fn);
  },
  // Projects
  listProjects: () => ipcRenderer.invoke('projects:list'),
  getProject: (id) => ipcRenderer.invoke('projects:get', id),
  prepareProjectQa: (id) => ipcRenderer.invoke('projects:qa-prepare', id),
  addProject: (dir) => ipcRenderer.invoke('projects:add', dir),
  updateProject: (id, patch) => ipcRenderer.invoke('projects:update', id, patch),
  removeProject: (id) => ipcRenderer.invoke('projects:remove', id),
  setLastOpened: (id) => ipcRenderer.invoke('projects:setLastOpened', id),
  markProjectReviewSeen: (id) => ipcRenderer.invoke('projects:markReviewSeen', id),
  onProjectStartupStatus: (cb) => {
    const fn = (_e, projectId, status) => cb(projectId, status);
    ipcRenderer.on('projects:startupStatus', fn);
    return () => ipcRenderer.off('projects:startupStatus', fn);
  },
  onProjectTaskStatus: (cb) => {
    const fn = (_e, projectId, status) => cb(projectId, status);
    ipcRenderer.on('projects:taskStatus', fn);
    return () => ipcRenderer.off('projects:taskStatus', fn);
  },
  homeDir: () => ipcRenderer.invoke('os:home'),
  monitorEvent: (type, payload) => ipcRenderer.send('monitor:event', { type, payload: payload || {} }),
  pickDir: (title) => ipcRenderer.invoke('dialog:pickDir', title),
  openExternal: (path) => ipcRenderer.invoke('shell:openPath', path),
  revealPath: (path) => ipcRenderer.invoke('shell:showItemInFolder', path),
  createWorktree: (srcDir, baseDir, branch, base) => ipcRenderer.invoke('git:worktreeAdd', srcDir, baseDir, branch, base),
  assignedTickets: (projectId, options) => ipcRenderer.invoke('projects:assignedTickets', projectId, options),
  ticketAnalysisPrompt: (projectId, ticket) => ipcRenderer.invoke('projects:ticketAnalysisPrompt', projectId, ticket),
  startTicket: (projectId, ticket) => ipcRenderer.invoke('projects:startTicket', projectId, ticket),
  localBranches: (dir) => ipcRenderer.invoke('git:localBranches', dir),
  branchInfo: (dir) => ipcRenderer.invoke('git:branchInfo', dir),
  mainCheckout: (dir) => ipcRenderer.invoke('git:mainCheckout', dir),
  // Worktree lifecycle
  prepareWorktree: (id) => ipcRenderer.invoke('worktree:prepare', id),
  inspectWorktreeRules: (dir) => ipcRenderer.invoke('worktree:inspectRules', dir),
  removeWorktree: (dir, opts) => ipcRenderer.invoke('git:worktreeRemove', dir, opts),
  teardownWorktree: (manifest, dir) => ipcRenderer.invoke('worktree:teardown', manifest, dir),
  // Git-host review integration (GitHub/GitLab)
  forgeHost: (dir) => ipcRenderer.invoke('forge:host', dir),
  forgeConnect: (host, token) => ipcRenderer.invoke('forge:connect', host, token),
  forgeDisconnect: (host) => ipcRenderer.invoke('forge:disconnect', host),
  forgeReviewCache: (dir, sel) => ipcRenderer.invoke('forge:reviewCache', dir, sel),
  forgeReviews: (dir, sel) => ipcRenderer.invoke('forge:reviews', dir, sel),
  forgeReply: (dir, ref, body) => ipcRenderer.invoke('forge:reply', dir, ref, body),
  forgeResolve: (dir, ref, resolved) => ipcRenderer.invoke('forge:resolve', dir, ref, resolved),
  forgeBranches: (dir) => ipcRenderer.invoke('forge:branches', dir),
  forgeBranchStatus: (dir, remote) => ipcRenderer.invoke('forge:branchStatus', dir, remote),
  forgeFetchOrigin: (dir, opts) => ipcRenderer.invoke('forge:fetchOrigin', dir, opts || {}),
  forgePushOrigin: (dir, opts) => ipcRenderer.invoke('forge:pushOrigin', dir, opts || {}),
  forgePipelineDefinitions: (dir) => ipcRenderer.invoke('forge:pipelineDefinitions', dir),
  forgePipelines: (dir, opts) => ipcRenderer.invoke('forge:pipelines', dir, opts || {}),
  forgePipeline: (dir, ref) => ipcRenderer.invoke('forge:pipeline', dir, ref),
  forgeRunPipeline: (dir, opts) => ipcRenderer.invoke('forge:runPipeline', dir, opts || {}),
  forgeRetryPipeline: (dir, ref, opts) => ipcRenderer.invoke('forge:retryPipeline', dir, ref, opts || {}),
  forgeCancelPipeline: (dir, ref) => ipcRenderer.invoke('forge:cancelPipeline', dir, ref),
  forgePipelineJobs: (dir, ref) => ipcRenderer.invoke('forge:pipelineJobs', dir, ref),
  forgePipelineJobLog: (dir, ref, opts) => ipcRenderer.invoke('forge:pipelineJobLog', dir, ref, opts || {}),
  forgePipelineArtifacts: (dir, ref) => ipcRenderer.invoke('forge:pipelineArtifacts', dir, ref),
  forgeDownloadPipelineArtifact: (dir, ref, opts) => ipcRenderer.invoke('forge:downloadPipelineArtifact', dir, ref, opts || {}),
  forgeCreatePr: (dir, fields) => ipcRenderer.invoke('forge:createPr', dir, fields),
  forgeUpdatePr: (dir, ref, patch) => ipcRenderer.invoke('forge:updatePr', dir, ref, patch),
  forgeMergeRequests: (dir, opts) => ipcRenderer.invoke('forge:mergeRequests', dir, opts || {}),
  forgeMergeRequest: (dir, iid) => ipcRenderer.invoke('forge:mergeRequest', dir, iid),
  forgeRerequestReview: (dir, iid, userId) => ipcRenderer.invoke('forge:rerequestReview', dir, iid, userId),

  // File tree
  readDir: (dirPath) => ipcRenderer.invoke('fs:readDir', dirPath),
  readFile: (filePath) => ipcRenderer.invoke('fs:readFile', filePath),
  readAttachment: (filePath) => ipcRenderer.invoke('fs:readAttachment', filePath),
  writeFile: (filePath, content) => ipcRenderer.invoke('fs:writeFile', filePath, content),
  createFile: (root, filePath) => ipcRenderer.invoke('fs:createFile', root, filePath),
  createDir: (root, dirPath) => ipcRenderer.invoke('fs:createDir', root, dirPath),
  renamePath: (root, fromPath, toPath) => ipcRenderer.invoke('fs:renamePath', root, fromPath, toPath),
  deletePath: (root, targetPath) => ipcRenderer.invoke('fs:deletePath', root, targetPath),
  readMedia: (filePath) => ipcRenderer.invoke('fs:readMedia', filePath),
  filePath: (file) => webUtils.getPathForFile(file),
  captureScreens: (opts) => ipcRenderer.invoke('capture:screens', opts || {}),
  captureScreenshot: (opts) => ipcRenderer.invoke('capture:screenshot', opts || {}),
  lintFile: (dir, absPath, content) => ipcRenderer.invoke('lint:run', dir, absPath, content),
  listFiles: (root, excludes) => ipcRenderer.invoke('fs:listFiles', root, excludes),
  searchContent: (dir, query) => ipcRenderer.invoke('search:content', dir, query),
  contextMemory: (dir) => ipcRenderer.invoke('context:memory', dir),
  contextFileSizes: (paths) => ipcRenderer.invoke('context:fileSizes', paths),
  depGraph: (dir) => ipcRenderer.invoke('dep:graph', dir),
  gitDiffStat: (dir) => ipcRenderer.invoke('git:diffStat', dir),
  refsFind: (dir, symbol) => ipcRenderer.invoke('refs:find', dir, symbol),
  traceCallers: (dir, symbol, opts) => ipcRenderer.invoke('trace:callers', dir, symbol, opts || {}),
  traceGetReport: (projectId, symbol) => ipcRenderer.invoke('trace:getReport', projectId, symbol),
  traceSaveReport: (projectId, symbol, markdown) => ipcRenderer.invoke('trace:saveReport', projectId, symbol, markdown),
  listPrompts: () => ipcRenderer.invoke('prompts:list'),
  savePrompts: (prompts) => ipcRenderer.invoke('prompts:save', prompts),
  importGithubPrompts: (url) => ipcRenderer.invoke('github:importPrompts', url),
  listAgents: () => ipcRenderer.invoke('agents:list'),
  saveAgents: (agents) => ipcRenderer.invoke('agents:save', agents),
  remoteSnapshot: () => ipcRenderer.invoke('remote:snapshot'),
  remoteSetEnabled: (enabled) => ipcRenderer.invoke('remote:setEnabled', !!enabled),
  remoteCreatePairing: (opts) => ipcRenderer.invoke('remote:createPairing', opts || {}),
  remoteTrustDevice: (payload) => ipcRenderer.invoke('remote:trustDevice', payload || {}),
  remoteRevokeDevice: (deviceId) => ipcRenderer.invoke('remote:revokeDevice', deviceId),
  remoteDisconnect: (sessionId) => ipcRenderer.invoke('remote:disconnect', sessionId),
  remoteLockdown: () => ipcRenderer.invoke('remote:lockdown'),
  remoteRelayStatus: () => ipcRenderer.invoke('remote:relayStatus'),
  remoteRelayConnect: (url) => ipcRenderer.invoke('remote:relayConnect', url),
  remoteRelayDisconnect: () => ipcRenderer.invoke('remote:relayDisconnect'),
  remoteLocalRelayStatus: () => ipcRenderer.invoke('remote:localRelayStatus'),
  remoteLocalRelayStart: () => ipcRenderer.invoke('remote:localRelayStart'),
  remoteLocalRelayStop: () => ipcRenderer.invoke('remote:localRelayStop'),
  onRemoteEvent: (cb) => {
    const fn = (_e, event) => cb(event);
    ipcRenderer.on('remote:event', fn);
    return () => ipcRenderer.off('remote:event', fn);
  },
  kbVisible: (projectId, collection) => ipcRenderer.invoke('kb:visible', projectId, collection),
  kbGet: (id, collection) => ipcRenderer.invoke('kb:get', id, collection),
  kbSave: (entry) => ipcRenderer.invoke('kb:save', entry),
  kbPatch: (patch) => ipcRenderer.invoke('kb:patch', patch),
  kbRemove: (id, collection) => ipcRenderer.invoke('kb:remove', id, collection),
  kbSearch: (query, projectId, collection, limit) => ipcRenderer.invoke('kb:search', query, projectId, collection, limit),
  kbCollections: () => ipcRenderer.invoke('kb:collections'),
  kbGraph: (projectId, collection) => ipcRenderer.invoke('kb:graph', projectId, collection),
  kbClusters: (projectId, collection) => ipcRenderer.invoke('kb:clusters', projectId, collection),
  kbWarm: (projectId, collection) => ipcRenderer.invoke('kb:warm', projectId, collection),
  kbAnonymize: (projectId, opts) => ipcRenderer.invoke('kb:anonymize', projectId, opts || {}),

  // Git
  gitBranch: (dir) => ipcRenderer.invoke('git:branch', dir),
  gitStatus: (dir) => ipcRenderer.invoke('git:status', dir),
  gitDiff: (dir, file, opts) => ipcRenderer.invoke('git:diff', dir, file, opts || {}),
  semanticDiff: (projectId, opts) => ipcRenderer.invoke('git:semanticDiff', projectId, opts || {}),
  reviewBriefing: (projectId, opts) => ipcRenderer.invoke('review:briefing', projectId, opts || {}),
  reviewOpenBriefingVideo: (videoPath) => ipcRenderer.invoke('review:openBriefingVideo', videoPath),
  gitPull: (dir) => ipcRenderer.invoke('git:pull', dir),
  gitPush: (dir) => ipcRenderer.invoke('git:push', dir),
  gitFetch: (dir) => ipcRenderer.invoke('git:fetch', dir),
  gitCommit: (dir, msg, stageAll) => ipcRenderer.invoke('git:commit', dir, msg, stageAll),
  gitCommitFiles: (dir, msg, files) => ipcRenderer.invoke('git:commitFiles', dir, msg, files),
  gitRevertFile: (dir, relPath) => ipcRenderer.invoke('git:revertFile', dir, relPath),
  gitRevertHunk: (dir, patch) => ipcRenderer.invoke('git:revertHunk', dir, patch),
  gitBranches: (dir) => ipcRenderer.invoke('git:branches', dir),
  gitCheckout: (dir, branch) => ipcRenderer.invoke('git:checkout', dir, branch),

  // Sessions
  startSession: (projectId, { resume, systemPrompt, model } = {}) =>
    ipcRenderer.invoke('session:start', projectId, { resume: !!resume, systemPrompt: systemPrompt || '', model: model || '' }),
  sendMessage: (projectId, text, task) => ipcRenderer.invoke('session:send', projectId, text, task),
  steerMessage: (projectId, text, task) => ipcRenderer.invoke('session:steer', projectId, text, task),
  boardTasks: (projectId) => ipcRenderer.invoke('board:list', projectId),
  boardMessages: (projectId, taskId) => ipcRenderer.invoke('board:messages', projectId, taskId),
  updateBoardTask: (projectId, taskId, patch) => ipcRenderer.invoke('board:update', projectId, taskId, patch),
  removeBoardTask: (projectId, taskId) => ipcRenderer.invoke('board:remove', projectId, taskId),
  saveBoardPrompt: (projectId, prompt) => ipcRenderer.invoke('board:savePrompt', projectId, prompt),
  removeBoardPrompt: (projectId, promptId) => ipcRenderer.invoke('board:removePrompt', projectId, promptId),
  onBoardChanged: (cb) => ipcRenderer.on('board:changed', (_e, projectId, snapshot) => cb(projectId, snapshot)),
  codexStatus: (projectId) => ipcRenderer.invoke('codex:status', projectId),
  interrupt: (projectId) => ipcRenderer.invoke('session:interrupt', projectId),
  setSessionModel: (projectId, model) => ipcRenderer.invoke('session:setModel', projectId, model),
  setSessionEffort: (projectId, effort) => ipcRenderer.invoke('session:setEffort', projectId, effort),
  classifyTask: (text) => ipcRenderer.invoke('model:classify', text),
  listTopics: (projectId) => ipcRenderer.invoke('topics:list', projectId),
  classifyTopics: (projectId, items) => ipcRenderer.invoke('topics:classify', projectId, items),
  createTopic: (projectId, input) => ipcRenderer.invoke('topics:create', projectId, input),
  updateTopic: (projectId, topicId, patch) => ipcRenderer.invoke('topics:update', projectId, topicId, patch),
  deleteTopic: (projectId, topicId) => ipcRenderer.invoke('topics:delete', projectId, topicId),
  addTopicRefs: (projectId, topicId, refs) => ipcRenderer.invoke('topics:add-refs', projectId, topicId, refs),
  stopSession: (projectId) => ipcRenderer.invoke('session:stop', projectId),
  stopTask: (projectId, taskId) => ipcRenderer.invoke('session:stopTask', projectId, taskId),
  mcpStatus: (projectId) => ipcRenderer.invoke('mcp:status', projectId),
  envSkills: (projectDir) => ipcRenderer.invoke('env:skills', projectDir),
  envHooks: (projectDir) => ipcRenderer.invoke('env:hooks', projectDir),
  mcpReconnect: (projectId, name) => ipcRenderer.invoke('mcp:reconnect', projectId, name),
  mcpToggle: (projectId, name, enabled) => ipcRenderer.invoke('mcp:toggle', projectId, name, enabled),
  sessionHistory: (projectId) => ipcRenderer.invoke('session:history', projectId),

  // Engines
  switchEngine: (projectId, target, mode, records) =>
    ipcRenderer.invoke('engine:switch', projectId, target, mode, records),
  engineModels: (engine) => ipcRenderer.invoke('engine:models', engine),
  integrationsStatus: () => ipcRenderer.invoke('integrations:status'),
  integrationLogin: (engine) => ipcRenderer.invoke('integrations:login', engine),
  onIntegrationLoginUrl: (cb) => ipcRenderer.on('integrations:login-url', (_e, payload) => cb(payload)),
  agentRuntimesStatus: () => ipcRenderer.invoke('agentRuntimes:status'),
  agentRuntimeUpdate: (kind) => ipcRenderer.invoke('agentRuntimes:update', kind),
  agentRuntimeInstall: (kind) => ipcRenderer.invoke('agentRuntimes:install', kind),

  // Permission prompts
  respondPermission: (requestId, result) =>
    ipcRenderer.send('permission:response', requestId, result),

  // Terminal
  termOpen: (projectId, size) => ipcRenderer.invoke('term:open', projectId, size),
  termInput: (projectId, data) => ipcRenderer.send('term:input', projectId, data),
  termResize: (projectId, cols, rows) => ipcRenderer.send('term:resize', projectId, cols, rows),
  termDetach: (projectId) => ipcRenderer.invoke('term:detach', projectId),
  onTermData: (cb) => ipcRenderer.on('term:data', (_e, projectId, data) => cb(projectId, data)),
  onTermExit: (cb) => ipcRenderer.on('term:exit', (_e, projectId, code) => cb(projectId, code)),

  // Debugger
  debugDiscoverTargets: (projectId) => ipcRenderer.invoke('debug:discoverTargets', projectId),
  debugListSources: (projectId, opts) => ipcRenderer.invoke('debug:listSources', projectId, opts || {}),
  debugToolchainStatus: () => ipcRenderer.invoke('debug:toolchainStatus'),
  debugInstallTool: (tool) => ipcRenderer.invoke('debug:installTool', tool),
  debugLaunch: (projectId, target, opts) => ipcRenderer.invoke('debug:launch', projectId, target, opts || {}),
  debugStop: (projectId) => ipcRenderer.invoke('debug:stop', projectId),
  debugSnapshot: (projectId) => ipcRenderer.invoke('debug:snapshot', projectId),
  debugCommand: (projectId, command, params) => ipcRenderer.invoke('debug:command', projectId, command, params || {}),
  debugSetBreakpoint: (projectId, file, line) => ipcRenderer.invoke('debug:setBreakpoint', projectId, file, line),
  debugRemoveBreakpoint: (projectId, breakpointId) => ipcRenderer.invoke('debug:removeBreakpoint', projectId, breakpointId),
  onDebugEvent: (cb) => {
    const fn = (_e, projectId, event) => cb(projectId, event);
    ipcRenderer.on('debug:event', fn);
    return () => ipcRenderer.off('debug:event', fn);
  },

  // Embedded browser (the agent controls the webview via these events)
  onBrowserAction: (cb) => ipcRenderer.on('browser:action', (_e, msg) => cb(msg)),
  browserActionResult: (id, result) => ipcRenderer.send('browser:action-result', id, result),

  // STT
  transcribe: (wavArrayBuffer, lang) => ipcRenderer.invoke('stt:transcribe', wavArrayBuffer, lang),
  sttStatus: () => ipcRenderer.invoke('stt:status'),
  sttStart: () => ipcRenderer.invoke('stt:start'),
  sttStop: () => ipcRenderer.invoke('stt:stop'),

  // Dictation (PipeWire on Linux, renderer Web Audio on macOS)
  dictStart: (lang) => ipcRenderer.invoke('dict:start', lang),
  dictStop: () => ipcRenderer.invoke('dict:stop'),
  dictEngine: () => ipcRenderer.invoke('dict:engine:get'),
  setDictEngine: (engine) => ipcRenderer.invoke('dict:engine:set', engine),
  dictAudio: (samples, sampleRate) => ipcRenderer.send('dict:audio', samples, sampleRate),
  onDictInterim: (cb) => ipcRenderer.on('dict:interim', (_e, p) => cb(p)),
  onDictFinal: (cb) => ipcRenderer.on('dict:final', (_e, p) => cb(p)),
  onDictPending: (cb) => ipcRenderer.on('dict:pending', (_e, p) => cb(p)),
  onDictError: (cb) => ipcRenderer.on('dict:error', (_e, p) => cb(p)),
  onCaptureShortcut: (cb) => ipcRenderer.on('capture:shortcut', (_e, p) => cb(p)),

  // Events from main
  onSessionEvent: (cb) =>
    ipcRenderer.on('session:event', (_e, projectId, event) => cb(projectId, event)),
  onEngineSwitched: (cb) => {
    const fn = (_e, payload) => cb(payload);
    ipcRenderer.on('engine:switched', fn);
    return () => ipcRenderer.off('engine:switched', fn);
  },
  onProjectModelChanged: (cb) => {
    const fn = (_e, project) => cb(project);
    ipcRenderer.on('project:model-changed', fn);
    return () => ipcRenderer.off('project:model-changed', fn);
  },
  onMonitorDispatch: (cb) => {
    const fn = (_e, tasks) => cb(tasks);
    ipcRenderer.on('monitor:dispatch', fn);
    return () => ipcRenderer.off('monitor:dispatch', fn);
  },
  monitorActivity: () => ipcRenderer.invoke('monitor:activity'),
  reportMonitorDispatch: (id, status, detail = '') => ipcRenderer.send('monitor:dispatch-status', id, status, detail),
  onMonitorActivityChanged: (cb) => {
    const fn = (_e, activity) => cb(activity);
    ipcRenderer.on('monitor:activity-changed', fn);
    return () => ipcRenderer.off('monitor:activity-changed', fn);
  },
  onSessionHandoff: (cb) => {
    const fn = (_e, payload) => cb(payload);
    ipcRenderer.on('session:handoff', fn);
    return () => ipcRenderer.off('session:handoff', fn);
  },
  onPermissionRequest: (cb) =>
    ipcRenderer.on('permission:request', (_e, req) => cb(req)),
  onPermissionResolved: (cb) =>
    ipcRenderer.on('permission:resolved', (_e, requestId, detail) => cb(requestId, detail)),
  onPermissionCancelled: (cb) =>
    ipcRenderer.on('permission:cancelled', (_e, requestId) => cb(requestId)),
  onSttStatus: (cb) => ipcRenderer.on('stt:status', (_e, msg) => cb(msg)),
  toggleDevTools: () => ipcRenderer.invoke('debug:toggleDevTools'),
  usageDashboard: (filters) => ipcRenderer.invoke('usage:dashboard', filters),
  usageTurn: (turnId) => ipcRenderer.invoke('usage:turn', turnId),
  usageLimits: (force) => ipcRenderer.invoke('usage:limits', force),
  onUsageUpdated: (cb) => ipcRenderer.on('usage:updated', (_e, projectId, payload) => cb(projectId, payload)),
  onUsageLimitsUpdated: (cb) => ipcRenderer.on('usage:limits-updated', (_e, payload) => cb(payload)),
});
