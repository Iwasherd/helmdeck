// Side panel logic. Tab visibility is reactive (App.svelte reads the store) — no DOM here.
import { sidePanel } from './model.svelte.js';
import { state, sessionState } from '../../entities/session/session.js';

// Switch the active side tab and remember it per project.
export function switchSideTab(tab) {
  sidePanel.tab = tab;
  if (state.activeId) sessionState(state.activeId).sideTab = tab;
}
