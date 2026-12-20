// ViewModel for the treemap/heatmap modal.
// items: [{label, note, value, color, tip, path}]. onClick(cell) optional.
export const treemapStore = $state({ open: false, title: '', legend: '', items: [], onClick: null });
