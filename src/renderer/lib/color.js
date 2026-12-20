// Color utilities (for treemap/heatmap). Extracted from app.js (Stage D).
const hx = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

export function parseRGB(color) {
  if (color.startsWith('#')) return hx(color);
  const m = color.match(/(\d+),\s*(\d+),\s*(\d+)/);
  return m ? [+m[1], +m[2], +m[3]] : [40, 40, 40];
}

// Readable text color on a background (by perceived luminance).
export function textOn(color) {
  const [r, g, b] = parseRGB(color);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.55 ? '#14130f' : '#f0eee6';
}

// Linear interpolation between two hex colors (t∈[0,1]) → 'rgb(r,g,b)'.
export function mixColor(a, b, t) {
  const pa = hx(a), pb = hx(b);
  const c = pa.map((v, k) => Math.round(v + (pb[k] - v) * Math.max(0, Math.min(1, t))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
