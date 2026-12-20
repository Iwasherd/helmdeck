// ViewModels for the context widgets (gauge ring, inspector popover, nudge).
// ctxGauge — the ring near the composer; ctxPanelStore — the inspector body.
export const ctxGauge = $state({ used: 0, win: 200_000, model: '', visible: false });
export const ctxPanelStore = $state({ loading: false, hasProject: true, breakdown: null });
