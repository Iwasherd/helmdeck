const actions = {};

export function registerUiActions(nextActions = {}) {
  for (const [name, fn] of Object.entries(nextActions || {})) {
    if (typeof fn !== 'function') continue;
    actions[name] = actions[name] || [];
    if (!actions[name].includes(fn)) actions[name].push(fn);
  }
}

export function runUiAction(name, ...args) {
  let result;
  for (const fn of actions[name] || []) result = fn(...args);
  return result;
}
