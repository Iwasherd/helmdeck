// Pure pan/zoom math for the diagram widget (Stage D).
// Transform model: translate(tx,ty) scale(scale), transform-origin: 0 0.

export function clampScale(s, min = 0.2, max = 6) {
  return Math.min(max, Math.max(min, s));
}

// Zoom toward point (cx,cy) in stage viewport coordinates: the point under the cursor stays
// in place. Returns the new {scale, tx, ty}.
export function zoomAt({ scale, tx, ty }, newScale, cx, cy) {
  const ns = clampScale(newScale);
  const px = (cx - tx) / scale; // content point under the cursor (before zoom)
  const py = (cy - ty) / scale;
  return { scale: ns, tx: cx - px * ns, ty: cy - py * ns };
}

// Initial centering of content in the stage (scale=1). Large content → to (0,0).
export function centerOffset(stageW, stageH, contentW, contentH) {
  return {
    scale: 1,
    tx: Math.max(0, (stageW - contentW) / 2),
    ty: Math.max(0, (stageH - contentH) / 2),
  };
}

// Initial "fit to stage": scale the content to the stage size (with padding) within
// [min,max], then center. Small diagrams are enlarged (text stays readable),
// large ones are shrunk to fit.
export function fitOffset(stageW, stageH, contentW, contentH, { min = 0.2, max = 4, pad = 48 } = {}) {
  if (!stageW || !stageH || !contentW || !contentH) return { scale: 1, tx: 0, ty: 0 };
  const raw = Math.min((stageW - pad) / contentW, (stageH - pad) / contentH);
  const scale = clampScale(raw, min, max);
  return {
    scale,
    tx: Math.max(0, (stageW - contentW * scale) / 2),
    ty: Math.max(0, (stageH - contentH * scale) / 2),
  };
}
