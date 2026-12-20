let actions = {};

export function registerHeaderActions(nextActions = {}) {
  actions = nextActions || {};
}

export function runHeaderAction(action) {
  const fn = actions[action];
  if (fn) fn();
}
