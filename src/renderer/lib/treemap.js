// Squarified treemap layout (without D3). Extracted from app.js (Stage A).
// data: [{ value, ...meta }] → [{ x, y, w, h, ...meta }] within the rectangle (x,y,w,h).
export function squarify(data, x, y, w, h) {
  const out = [];
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total <= 0 || !data.length || w <= 0 || h <= 0) return out;
  const scale = (w * h) / total;
  const items = data.map((d) => ({ ...d, area: d.value * scale }));
  let rx = x, ry = y, rw = w, rh = h;
  let i = 0;
  const worst = (row, len) => {
    const s = row.reduce((a, b) => a + b.area, 0);
    const mx = Math.max(...row.map((z) => z.area));
    const mn = Math.min(...row.map((z) => z.area));
    const l2 = len * len;
    return Math.max((l2 * mx) / (s * s), (s * s) / (l2 * mn));
  };
  while (i < items.length) {
    if (rw <= 0 || rh <= 0) break;     // degenerate rectangle — bail out
    const vertical = rw < rh;          // short side — lay the row along it
    const len = vertical ? rw : rh;
    const row = [items[i]];
    let j = i + 1;
    while (j < items.length && worst([...row, items[j]], len) <= worst(row, len)) {
      row.push(items[j]); j++;
    }
    const rowArea = row.reduce((a, b) => a + b.area, 0);
    const thick = rowArea / len;
    let off = 0;
    for (const it of row) {
      const frac = it.area / rowArea;
      if (vertical) { out.push({ ...it, x: rx + off, y: ry, w: len * frac, h: thick }); off += len * frac; }
      else { out.push({ ...it, x: rx, y: ry + off, w: thick, h: len * frac }); off += len * frac; }
    }
    if (vertical) { ry += thick; rh -= thick; } else { rx += thick; rw -= thick; }
    i = j;
  }
  return out;
}
