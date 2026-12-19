'use strict';
/* Exact geometry solution diagrams.
   A diagram is drawn only when its coordinates can be derived from the
   problem statement or its worked solution: true side ratios, true
   angles, named points where the problem names them, and dimension
   lines for the given lengths. There is deliberately no generic
   schematic fallback: a figure that does not match the problem is
   worse than no figure. Call only in post-submit/review payloads, so
   solution annotations can never leak an answer before submission. */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const INK = '#17365d', RED = '#c2410c', BLUE = '#2563eb', FILL = '#dbeafe', FILL2 = '#fef3c7', GRID = '#c7d7ee';
const fmt = (n) => {
  const r = Math.round(Number(n) * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r);
};
/* Diagram labels are mathematics, so they carry a LaTeX form in a
   data-latex attribute. The client renders that with KaTeX in a
   foreignObject overlay at the same spot; the plain SVG text stays
   as the fallback when KaTeX cannot load. Prose captions (three or
   more ordinary words) return null and stay plain text. Fractions,
   radicals, exponents, variables, angle measures, coordinates and
   units all convert. */
const MATH_WORDS = new Set(['side', 'height', 'area', 'angle', 'diagonal', 'focus', 'coin', 'cut', 'fold', 'line', 'center', 'centre', 'legs', 'leg', 'square', 'hexagon', 'central', 'shaded', 'minus', 'degrees', 'degree', 'pi', 'root', 'over', 'radius', 'base', 'width', 'length', 'perimeter', 'hypotenuse', 'east', 'north', 'apart', 'hands', 'on', 'the', 'is', 'and', 'by', 'per', 'cm', 'mm', 'km', 'm']);
function labelToLatex(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s || s.length > 52) return null;
  const words = s.match(/[A-Za-z]+/g) || [];
  const prose = words.filter(w => w.length >= 3 && !MATH_WORDS.has(w.toLowerCase()) && !/^[A-Z]+$/.test(w));
  const hasMath = /[0-9=√°π²³×÷<>′∠△]|\b(?:angle|side|height|area|diagonal|focus|radius)\b/i.test(s)
    || /^[A-Za-z]$/.test(s) || /\b[A-Z]{2,4}\b/.test(s) || /^[A-Za-z]\/[A-Za-z0-9]$/.test(s);
  if (!hasMath || prose.length >= 3) return null;
  /* Long wordy captions stay plain even when they mention numbers. */
  if (s.length > 28 && words.length >= 5 && !/[=√°²³<>]/.test(s)) return null;
  let out = s.replace(/&/g, '\\&').replace(/\$/g, '\\$').replace(/#/g, '\\#').replace(/%/g, '\\%');
  /* Literal braces ("the {7/3} star") must stay visible, a clock
     time must not get relation spacing around its colon, and an
     ellipsis is \ldots, not three full stops. Keep this in step
     with diagramLabelLatex in public/app.js. */
  out = out.replace(/\{/g, '\\{').replace(/\}/g, '\\}');
  out = out.replace(/\b(\d{1,2}:\d{2})\b/g, '\\text{$1}');
  out = out.replace(/\.\.\.|…/g, '\\ldots ');
  out = out.replace(/\broot\s+(\d+(?:\.\d+)?|[A-Za-z])\b/gi, '\\sqrt{$1}');
  out = out.replace(/√\(([^()]*)\)/g, (m, inner) => '\\sqrt{' + inner + '}');
  out = out.replace(/√([0-9]+(?:\.[0-9]+)?|[A-Za-z])/g, '\\sqrt{$1}');
  out = out.replace(/∛([0-9]+(?:\.[0-9]+)?|[A-Za-z])/g, '\\sqrt[3]{$1}');
  out = out.replace(/(\d+)\s*\/\s*(\d+)/g, '\\frac{$1}{$2}');
  out = out.replace(/(?<![A-Za-z0-9])([A-Za-z])\/(\d+|[A-Za-z])(?![A-Za-z0-9])/g, '\\frac{$1}{$2}');
  out = out.replace(/(?<![A-Za-z0-9])(\d+)\/([A-Za-z])(?![A-Za-z0-9])/g, '\\frac{$1}{$2}');
  const sup = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
  out = out.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, run => '^{' + [...run].map(c => sup[c]).join('') + '}');
  out = out.replace(/°/g, '^\\circ').replace(/\bdegrees?\b/gi, '^\\circ');
  /* One pass for both spellings: replacing π first and then the
     word pi re-matches the "pi" inside the new \pi and doubles the
     backslash ("25\\pi"), which KaTeX renders as a line break. */
  out = out.replace(/π|(?<![A-Za-z])pi(?![A-Za-z])/gi, '\\pi');
  out = out.replace(/×/g, '\\times ').replace(/÷/g, '\\div ').replace(/[·∙]/g, '\\cdot ');
  out = out.replace(/≤/g, '\\le ').replace(/≥/g, '\\ge ').replace(/≠/g, '\\ne ');
  out = out.replace(/△\s*/g, '\\triangle ').replace(/∠\s*/g, '\\angle ');
  out = out.replace(/(\d)(st|nd|rd|th)\b/g, '$1\\text{$2}');
  out = out.replace(/′/g, "'").replace(/−/g, '-');
  out = out.replace(/\bangle\s+/gi, '\\angle ');
  out = out.replace(/\bminus\b/gi, '-');
  out = out.replace(/(\d)\s*(cm|mm|km|m)\b/g, (m,d,u) => d + '\\ \\text{' + u + '}');
  /* Remaining ordinary words become \text{...} with their spacing;
     point names (PA, ABCD), variables (a, r, x) and the commands
     inserted above stay mathematical italic. */
  out = out.replace(/(\\[a-zA-Z]+)|([A-Za-z]+)/g, (m, cmd, word) => {
    if (cmd) return cmd;
    if (/^[A-Z]+$/.test(word) || word.length === 1) return word;
    if (/^(?:ab|xy|rs|st|nd|rd|th|cm|mm|km|ft|in)$/.test(word)) return word;
    return '\\text{' + word + '}';
  });
  out = out.replace(/\\text\{([^}]*)\} /g, '\\text{$1 }').replace(/(?<!\\) \\text\{/g, '\\ \\text{');
  /* Collapse any doubled command backslash left by older stored
     labels so KaTeX never sees a line-break command. */
  out = out.replace(/\\\\(?=[a-zA-Z])/g, '\\');
  return out;
}
/* Add data-latex to the text elements of a stored hand-made diagram
   so stored figures get the same KaTeX labels as generated ones. */
function annotateDiagramLatex(svg) {
  return String(svg || '').replace(/<text([^>]*)>([^<]*)<\/text>/g, (m, attrs, body) => {
    if (/data-latex=/.test(attrs)) {
      /* Older stored labels can carry a doubled command backslash
         ("25\\pi"); collapse it before the client renders it. */
      return m.replace(/data-latex="([^"]*)"/, (whole, latex) =>
        'data-latex="' + latex.replace(/\\\\(?=[a-zA-Z])/g, '\\') + '"');
    }
    const plain = body.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    const latex = labelToLatex(plain);
    return latex ? `<text${attrs} data-latex="${esc(latex)}">${body}</text>` : m;
  });
}
function text(x, y, s, size = 13, anchor = 'middle', fill = INK, weight = '600') {
  const latex = labelToLatex(s);
  const attr = latex ? ` data-latex="${esc(latex)}"` : '';
  return `<text x="${fmt(x)}" y="${fmt(y)}" text-anchor="${anchor}" font-size="${size}" font-family="Inter, ui-sans-serif, system-ui, sans-serif" font-weight="${weight}" fill="${fill}" paint-order="stroke" stroke="#ffffff" stroke-width="3.5" stroke-linejoin="round"${attr}>${esc(s)}</text>`;
}
function pill(x, y, s, fill = RED, anchor = null, fixed = false) {
  const label = String(s);
  const size = label.length > 26 ? 10 : 11;
  const w = Math.max(28, label.length * (size === 10 ? 6.4 : 7.0) + 16);
  /* KaTeX fractions and radicals are taller than plain text; keep the
     pill just tall enough for that overlay, no taller. */
  const h = /[√/²³]/.test(label) ? 26 : 20;
  const ax = anchor ? anchor[0] : x, ay = anchor ? anchor[1] : y;
  return `<g class="diagram-label" data-anchor-x="${fmt(ax)}" data-anchor-y="${fmt(ay)}"${fixed ? ' data-fixed="1"' : ''}><rect x="${fmt(x - w / 2)}" y="${fmt(y - h / 2)}" width="${fmt(w)}" height="${h}" rx="${fmt(h / 2)}" fill="#ffffff" stroke="${fill}" stroke-width="1.1" opacity="0.97"/>${text(x, y + 4, s, size, 'middle', fill, '700')}</g>`;
}
function svg(body, caption, w = 360, h = 264) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px;display:block;margin:0 auto" role="img" aria-label="${esc(caption)}">`
    + `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="14" fill="#f8fbff" stroke="#bfd4f2"/>`
    + declutterLabels(body, w, h)
    + text(w / 2, h - 11, caption, String(caption).length > 52 ? 11 : 12, 'middle', '#33547c', '600')
    + '</svg>';
}
/* Fit model coordinates into the panel with one equal scale on both
   axes, so every drawn length and angle is the true one. */
function fitter(points, box = { x: 56, y: 36, w: 248, h: 164 }) {
  // Reserve a margin on every side for outside labels and a clear
  // caption strip at the bottom; exact ratios are unchanged.
  box = { x: Math.max(box.x, 58), y: Math.max(box.y, 40),
    w: Math.min(box.w, 244), h: Math.min(box.h, 156) };
  if (box.x + box.w > 302) box.x = 302 - box.w;
  if (box.y + box.h > 196) box.y = 196 - box.h;
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = Math.max(maxX - minX, 1e-9), spanY = Math.max(maxY - minY, 1e-9);
  const k = Math.min(box.w / spanX, box.h / spanY);
  const ox = box.x + (box.w - spanX * k) / 2, oy = box.y + (box.h - spanY * k) / 2;
  return (p) => [ox + (p[0] - minX) * k, oy + (maxY - p[1]) * k];
}
const ptsAttr = (pts) => pts.map(p => `${fmt(p[0])},${fmt(p[1])}`).join(' ');
function dot(p, fill = RED, r = 4) { return `<circle cx="${fmt(p[0])}" cy="${fmt(p[1])}" r="${r}" fill="${fill}" stroke="#ffffff" stroke-width="1.5"/>`; }
function seg(a, b, color = INK, width = 2.2, dash = '') {
  return `<line x1="${fmt(a[0])}" y1="${fmt(a[1])}" x2="${fmt(b[0])}" y2="${fmt(b[1])}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}
function poly(pts, fill = FILL, color = INK, width = 2.4) {
  return `<polygon points="${ptsAttr(pts)}" fill="${fill}" stroke="${color}" stroke-width="${width}" stroke-linejoin="round"/>`;
}
/* Dimension line with end ticks, offset to one side of segment a-b. */
function dim(a, b, label, side = 1, dist = 20) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * side, ny = (dx / len) * side;
  const a2 = [a[0] + nx * dist, a[1] + ny * dist], b2 = [b[0] + nx * dist, b[1] + ny * dist];
  const tick = (p) => seg([p[0] - nx * 5, p[1] - ny * 5], [p[0] + nx * 5, p[1] + ny * 5], RED, 1.8);
  const mx = (a2[0] + b2[0]) / 2 + nx * 12, my = (a2[1] + b2[1]) / 2 + ny * 12;
  return seg(a, a2, '#94a9c7', 1, '3 3') + seg(b, b2, '#94a9c7', 1, '3 3')
    + seg(a2, b2, RED, 1.8) + tick(a2) + tick(b2) + pill(mx, my, label, RED, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
}
function rightMark(v, a, b, size = 15) {
  const u = norm(sub(a, v)), w = norm(sub(b, v));
  const p1 = add(v, mul(u, size)), p2 = add(add(v, mul(u, size)), mul(w, size)), p3 = add(v, mul(w, size));
  return `<polyline points="${ptsAttr([p1, p2, p3])}" fill="none" stroke="${RED}" stroke-width="2"/>`;
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const norm = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
function angleArc(v, a, b, label, r = 26) {
  let a1 = Math.atan2(a[1] - v[1], a[0] - v[0]), a2 = Math.atan2(b[1] - v[1], b[0] - v[0]);
  let d = a2 - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const p1 = [v[0] + r * Math.cos(a1), v[1] + r * Math.sin(a1)];
  const p2 = [v[0] + r * Math.cos(a1 + d), v[1] + r * Math.sin(a1 + d)];
  const mid = a1 + d / 2;
  const lp = [v[0] + (r + 21) * Math.cos(mid), v[1] + (r + 21) * Math.sin(mid)];
  return `<path d="M ${fmt(p1[0])} ${fmt(p1[1])} A ${r} ${r} 0 0 ${d > 0 ? 1 : 0} ${fmt(p2[0])} ${fmt(p2[1])}" fill="none" stroke="${RED}" stroke-width="2"/>`
    + (label ? pill(lp[0], lp[1], label, RED, v) : '');
}
function vertexLabels(pts, labels, centroid) {
  let out = '';
  pts.forEach((p, i) => {
    if (!labels[i]) return;
    const dir = norm(sub(p, centroid || [180, 124]));
    out += dot(p) + text(p[0] + dir[0] * 19, p[1] + dir[1] * 19 + 5, labels[i], 14, 'middle', INK, '800');
  });
  return out;
}
const centroid = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
/* ---------- label collision avoidance ----------
   Labels are the last thing placed. Every pill and movable point
   label is scored against the drawn geometry (segments, polygon
   edges and fills, circles, points), the other labels, the panel
   bounds and the caption strip. A label that would cover a segment
   or a point moves to the nearest clear spot, preferring outside
   the shape, and gets a thin leader line back to its anchor when it
   had to move far. Exact coordinates never change; only labels do.
   Bounding boxes include room for the KaTeX overlay that replaces
   the plain text in the browser. */
const attrOf = (attrs, name) => {
  const m = String(attrs).match(new RegExp(name + '="([^"]*)"'));
  return m ? m[1] : '';
};
const numAttr = (attrs, name, dflt = 0) => {
  const v = parseFloat(attrOf(attrs, name));
  return Number.isFinite(v) ? v : dflt;
};
function parsePointsAttr(s) {
  return String(s || '').trim().split(/\s+/).filter(Boolean).map(pair => pair.split(',').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite));
}
function collectObstacles(body) {
  const segs = [], points = [], fills = [];
  const weightFor = (attrs) => {
    const stroke = attrOf(attrs, 'stroke');
    if (stroke === GRID || stroke === '#c7d7ee') return 22;
    if (stroke === '#94a9c7') return 70;
    if (/stroke-dasharray/.test(attrs)) return 450;
    return 1400;
  };
  const addSeg = (a, b, w) => { if (a && b) segs.push({ a, b, w }); };
  const addRing = (pts, attrs, closed) => {
    const w = weightFor(attrs);
    for (let i = 0; i + 1 < pts.length; i++) addSeg(pts[i], pts[i + 1], w);
    if (closed && pts.length > 2) addSeg(pts[pts.length - 1], pts[0], w);
    const fill = attrOf(attrs, 'fill');
    if (closed && fill && fill !== 'none') fills.push({ kind: 'poly', pts });
  };
  let m;
  const lineRe = /<line\b([^>]*)\/>/g;
  while ((m = lineRe.exec(body))) {
    if (/diagram-leader/.test(m[1])) continue;
    addSeg([numAttr(m[1], 'x1'), numAttr(m[1], 'y1')], [numAttr(m[1], 'x2'), numAttr(m[1], 'y2')], weightFor(m[1]));
  }
  const polyRe = /<(polygon|polyline)\b([^>]*)\/>/g;
  while ((m = polyRe.exec(body))) addRing(parsePointsAttr(attrOf(m[2], 'points')), m[2], m[1] === 'polygon');
  const rectRe = /<rect\b([^>]*)\/>/g;
  while ((m = rectRe.exec(body))) {
    const x = numAttr(m[1], 'x'), y = numAttr(m[1], 'y'), w = numAttr(m[1], 'width'), h = numAttr(m[1], 'height');
    if (w < 10 || h < 10) continue;
    if (w > 340 && h > 240) continue; // panel background
    addRing([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], m[1], true);
  }
  const circRe = /<circle\b([^>]*)\/>/g;
  while ((m = circRe.exec(body))) {
    const c = [numAttr(m[1], 'cx'), numAttr(m[1], 'cy')], r = numAttr(m[1], 'r');
    if (r <= 6.5) { points.push(c); continue; }
    const pts = [];
    for (let i = 0; i < 28; i++) { const a = i * 2 * Math.PI / 28; pts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
    addRing(pts, m[1], true);
    fills.push({ kind: 'circle', c, rx: r, ry: r });
  }
  const ellRe = /<ellipse\b([^>]*)\/>/g;
  while ((m = ellRe.exec(body))) {
    const c = [numAttr(m[1], 'cx'), numAttr(m[1], 'cy')], rx = numAttr(m[1], 'rx'), ry = numAttr(m[1], 'ry');
    const pts = [];
    for (let i = 0; i < 32; i++) { const a = i * 2 * Math.PI / 32; pts.push([c[0] + rx * Math.cos(a), c[1] + ry * Math.sin(a)]); }
    addRing(pts, m[1], true);
    fills.push({ kind: 'circle', c, rx, ry });
  }
  const pathRe = /<path\b([^>]*)\/>/g;
  while ((m = pathRe.exec(body))) {
    const d = attrOf(m[1], 'd');
    const toks = d.match(/[MLAZ]|-?\d+(?:\.\d+)?/g) || [];
    let cur = null, start = null;
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t === 'M' || t === 'L') {
        const p = [Number(toks[i + 1]), Number(toks[i + 2])]; i += 2;
        if (t === 'L' && cur) addSeg(cur, p, weightFor(m[1]));
        if (t === 'M') start = p;
        cur = p;
      } else if (t === 'A') {
        const p = [Number(toks[i + 6]), Number(toks[i + 7])]; i += 7;
        if (cur) addSeg(cur, p, weightFor(m[1]));
        cur = p;
      } else if (t === 'Z') {
        if (cur && start) addSeg(cur, start, weightFor(m[1]));
        cur = start;
      }
    }
  }
  return { segs, points, fills };
}
const rectOf = (cx, cy, w, h) => ({ x1: cx - w / 2, y1: cy - h / 2, x2: cx + w / 2, y2: cy + h / 2 });
function pointInRect(p, r, pad = 0) { return p[0] >= r.x1 - pad && p[0] <= r.x2 + pad && p[1] >= r.y1 - pad && p[1] <= r.y2 + pad; }
function segRectInsideLen(a, b, r) {
  // Sampled length of the segment lying inside the rect.
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!len) return pointInRect(a, r) ? 1 : 0;
  if (Math.max(a[0], b[0]) < r.x1 || Math.min(a[0], b[0]) > r.x2 ||
      Math.max(a[1], b[1]) < r.y1 || Math.min(a[1], b[1]) > r.y2) return 0;
  let inside = 0;
  const N = 12;
  for (let i = 0; i <= N; i++) {
    const p = [a[0] + (b[0] - a[0]) * i / N, a[1] + (b[1] - a[1]) * i / N];
    if (pointInRect(p, r)) inside++;
  }
  return inside ? Math.max(2, len * inside / (N + 1)) : 0;
}
function pointInFill(p, f) {
  if (f.kind === 'circle') {
    const dx = (p[0] - f.c[0]) / (f.rx || 1), dy = (p[1] - f.c[1]) / (f.ry || 1);
    return dx * dx + dy * dy < 0.92;
  }
  let inside = false;
  const pts = f.pts;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    if (((pts[i][1] > p[1]) !== (pts[j][1] > p[1])) &&
        (p[0] < (pts[j][0] - pts[i][0]) * (p[1] - pts[i][1]) / (pts[j][1] - pts[i][1]) + pts[i][0])) inside = !inside;
  }
  return inside;
}
function labelScore(cx, cy, label, obstacles, others, W, H) {
  const r = rectOf(cx, cy, label.w + 2, label.h + 2);
  let score = 0;
  const overL = Math.max(0, 5 - r.x1), overR = Math.max(0, r.x2 - (W - 5));
  const overT = Math.max(0, 5 - r.y1), overB = Math.max(0, r.y2 - (H - 24));
  score += (overL + overR + overT) * 900 + overB * 1400;
  if (overL || overR || overT || overB) score += 6000;
  for (const s of obstacles.segs) {
    const inside = segRectInsideLen(s.a, s.b, r);
    if (inside) score += s.w * (0.35 + inside / 34);
  }
  for (const p of obstacles.points) if (pointInRect(p, r, 2)) score += 1100;
  // Covering filled interior is not fatal, but outside is cleaner.
  const probes = [[cx, cy], [r.x1 + 3, r.y1 + 3], [r.x2 - 3, r.y1 + 3], [r.x1 + 3, r.y2 - 3], [r.x2 - 3, r.y2 - 3]];
  for (const f of obstacles.fills) for (const p of probes) if (pointInFill(p, f)) score += (label.kind === 'text' ? 10 : f.kind === 'circle' ? 16 : 85);
  for (const o of others) {
    const or2 = rectOf(o.cx, o.cy, o.w + 2, o.h + 2);
    const ix = Math.min(r.x2, or2.x2) - Math.max(r.x1, or2.x1);
    const iy = Math.min(r.y2, or2.y2) - Math.max(r.y1, or2.y1);
    if (ix > 0 && iy > 0) score += 500 + ix * iy * 2.2;
  }
  return score;
}
function extractLabels(body) {
  const labels = [];
  let out = String(body).replace(/<g class="diagram-label"([^>]*)><rect\b([^>]*)\/><text\b([^>]*)>([^<]*)<\/text><\/g>/g,
    (m, gAttrs, rAttrs, tAttrs, content) => {
      const w = numAttr(rAttrs, 'width'), h = numAttr(rAttrs, 'height');
      const cx = numAttr(rAttrs, 'x') + w / 2, cy = numAttr(rAttrs, 'y') + h / 2;
      labels.push({ kind: 'pill', cx, cy, w, h, content,
        stroke: attrOf(rAttrs, 'stroke') || RED,
        size: numAttr(tAttrs, 'font-size', 11),
        anchor: [numAttr(gAttrs, 'data-anchor-x', cx), numAttr(gAttrs, 'data-anchor-y', cy)],
        fixed: /data-fixed="1"/.test(gAttrs) });
      return '@@LABEL' + (labels.length - 1) + '@@';
    });
  out = out.replace(/<text\b([^>]*)>([^<]*)<\/text>/g, (m, attrs, content) => {
    const size = numAttr(attrs, 'font-size', 13);
    const plain = content.replace(/&amp;/g, '&');
    // Axis letters, tick numbers and the clock 12 stay put.
    if (size <= 11.5 || plain === 'x' || plain === 'y' || plain === '12' || plain === '0' || plain === '1') return m;
    const x = numAttr(attrs, 'x'), y = numAttr(attrs, 'y');
    const w = Math.max(24, plain.length * size * 0.64 + 14);
    const h = /[√/²³]/.test(plain) ? size * 2.1 : size * 1.7;
    labels.push({ kind: 'text', cx: x, cy: y - size * 0.36, w, h, content,
      fill: attrOf(attrs, 'fill') || INK, size,
      weight: attrOf(attrs, 'font-weight') || '800',
      anchor: [x, y], fixed: false });
    return '@@LABEL' + (labels.length - 1) + '@@';
  });
  return { body: out, labels };
}
function renderPlacedLabel(label) {
  const dx = label.cx - label.ox, dy = label.cy - label.oy;
  const moved = Math.hypot(dx, dy);
  let leader = '';
  if (!label.fixed && moved > 22 && label.anchor) {
    // Leader from the label edge toward its anchor point.
    const a = label.anchor;
    const dir = norm(sub(a, [label.cx, label.cy]));
    const edge = [label.cx + dir[0] * Math.min(label.w / 2, 26), label.cy + dir[1] * (label.h / 2)];
    leader = `<line class="diagram-leader" x1="${fmt(edge[0])}" y1="${fmt(edge[1])}" x2="${fmt(a[0])}" y2="${fmt(a[1])}" stroke="#8aa3c4" stroke-width="1.1" stroke-dasharray="3 3" stroke-linecap="round"/>`;
  }
  if (label.kind === 'pill') {
    return leader + pill(label.cx, label.cy, label.content.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'),
      label.stroke, label.anchor, label.fixed);
  }
  return leader + text(label.cx, label.cy + label.size * 0.36,
    label.content.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'),
    label.size, 'middle', label.fill, label.weight);
}
function declutterLabels(body, W = 360, H = 264) {
  const { body: stripped, labels } = extractLabels(body);
  if (!labels.length) return body;
  const obstacles = collectObstacles(stripped);
  labels.forEach(l => { l.ox = l.cx; l.oy = l.cy; });
  // Worst-placed labels choose first; clear labels stay where drawn.
  const order = labels.map((l, i) => i).sort((i, j) =>
    labelScore(labels[j].cx, labels[j].cy, labels[j], obstacles, [], W, H) -
    labelScore(labels[i].cx, labels[i].cy, labels[i], obstacles, [], W, H));
  const placed = [];
  for (const idx of order) {
    const label = labels[idx];
    if (label.fixed) { placed.push(label); continue; }
    const unplaced = labels.filter((l, i) => i !== idx && !placed.includes(l));
    const rangeX = label.kind === 'text' ? 44 : 118;
    const rangeY = label.kind === 'text' ? 40 : 92;
    const step = label.kind === 'text' ? 6 : 9;
    let best = null;
    for (let dy = -rangeY; dy <= rangeY; dy += step) {
      for (let dx = -rangeX; dx <= rangeX; dx += step) {
        const cx = label.ox + dx, cy = label.oy + dy;
        const dist = Math.hypot(dx, dy);
        let score = labelScore(cx, cy, label, obstacles, placed, W, H);
        // Avoid landing on a label that has not moved yet.
        for (const o of unplaced) {
          const ix = Math.min(cx + label.w / 2, o.ox + o.w / 2) - Math.max(cx - label.w / 2, o.ox - o.w / 2);
          const iy = Math.min(cy + label.h / 2, o.oy + o.h / 2) - Math.max(cy - label.h / 2, o.oy - o.h / 2);
          if (ix > 0 && iy > 0) score += 260 + ix * iy * 1.1;
        }
        score += (label.kind === 'text' ? 0.09 : 0.028) * dist * dist;
        if (dist > 22) score += 42; // leader line cost
        // Prefer the side of the anchor the label started on.
        const side0 = Math.sign(label.ox - label.anchor[0]) || 1;
        if (Math.sign(cx - label.anchor[0]) === -side0 && Math.abs(cx - label.anchor[0]) > 14) score += 55;
        if (!best || score < best.score) best = { cx, cy, score };
      }
    }
    label.cx = best.cx; label.cy = best.cy;
    placed.push(label);
  }
  let out = stripped;
  labels.forEach((label, i) => { out = out.replace('@@LABEL' + i + '@@', renderPlacedLabel(label)); });
  return out;
}
/* Programmatic label audit for one generated diagram: counts labels
   covering segments or points, label overlaps, and labels outside
   the panel or into the caption strip. */
function labelAudit(svgText) {
  const W = 360, H = 264;
  const body = String(svgText || '')
    .replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
    .replace(/<rect x="1" y="1"[^>]*\/>/, '');
  // Drop the caption (last text element) before auditing labels.
  const noCaption = body.replace(/<text\b[^>]*>[^<]*<\/text>(?![\s\S]*<text\b)/, '');
  const { body: stripped, labels } = extractLabels(noCaption);
  const obstacles = collectObstacles(stripped);
  let segmentCover = 0, pointCover = 0, overlaps = 0, outOfBounds = 0, captionZone = 0;
  labels.forEach((l, i) => {
    const r = rectOf(l.cx, l.cy, l.w, l.h);
    if (r.x1 < 4 || r.x2 > W - 4 || r.y1 < 4) outOfBounds++;
    if (r.y2 > H - 24) captionZone++;
    for (const s of obstacles.segs) if (s.w >= 300 && segRectInsideLen(s.a, s.b, r) > 3) segmentCover++;
    for (const p of obstacles.points) if (pointInRect(p, r, 1)) pointCover++;
    for (let j = i + 1; j < labels.length; j++) {
      const o = labels[j], or2 = rectOf(o.cx, o.cy, o.w, o.h);
      const ix = Math.min(r.x2, or2.x2) - Math.max(r.x1, or2.x1);
      const iy = Math.min(r.y2, or2.y2) - Math.max(r.y1, or2.y1);
      if (ix > 2 && iy > 2) overlaps++;
    }
  });
  return { labels: labels.length, segmentCover, pointCover, overlaps, outOfBounds, captionZone };
}


/* ---------- spec renderers ---------- */
function renderPolygon(spec) {
  const model = spec.points;
  const fit = fitter(model.concat(spec.extraPoints || []), spec.box);
  const pts = model.map(fit);
  let g = spec.fill === false ? '' : poly(pts, spec.fillColor || FILL);
  if (spec.fill === false) g += `<polygon points="${ptsAttr(pts)}" fill="none" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>`;
  (spec.segments || []).forEach(s => {
    const a = s.aXY ? fit(s.aXY) : pts[s.a], b = s.bXY ? fit(s.bXY) : pts[s.b];
    g += seg(a, b, s.color || RED, s.width || 2, s.dash || '');
    if (s.label) {
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const n = norm(sub(b, a)); const off = s.labelSide || 1;
      g += pill(m[0] + (-n[1]) * 18 * off, m[1] + n[0] * 18 * off, s.label, s.color || RED, m);
    }
    if (s.dotA) g += dot(a, s.color || RED);
    if (s.dotB) g += dot(b, s.color || RED);
  });
  (spec.dims || []).forEach(d => {
    const a = pts[d.a], b = pts[d.b], cen = centroid(pts);
    const n = norm(sub(b, a));
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // Dimension line on the side away from the shape interior.
    const outward = ((-n[1]) * (mid[0] - cen[0]) + n[0] * (mid[1] - cen[1])) >= 0 ? 1 : -1;
    g += dim(a, b, d.label, outward, d.dist || 18);
  });
  (spec.rightAngles || []).forEach(i => {
    const n = pts.length;
    g += rightMark(pts[i], pts[(i + n - 1) % n], pts[(i + 1) % n]);
  });
  (spec.angles || []).forEach(a => {
    const n = pts.length;
    g += angleArc(pts[a.at], pts[(a.at + n - 1) % n], pts[(a.at + 1) % n], a.label, a.r || 26);
  });
  (spec.equalSides || []).forEach(([i, count]) => {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n = norm(sub(b, a));
    for (let k = 0; k < (count || 1); k++) {
      const o = (k - ((count || 1) - 1) / 2) * 8;
      const c = [m[0] + n[0] * o, m[1] + n[1] * o];
      g += seg([c[0] - n[1] * 6, c[1] + n[0] * 6], [c[0] + n[1] * 6, c[1] - n[0] * 6], RED, 2);
    }
  });
  (spec.circles || []).forEach(circ => {
    const c = fit(circ.xy), e = fit([circ.xy[0] + circ.r, circ.xy[1]]);
    g += `<circle cx="${fmt(c[0])}" cy="${fmt(c[1])}" r="${fmt(Math.abs(e[0] - c[0]))}" fill="rgba(254,243,199,0.45)" stroke="${circ.color || BLUE}" stroke-width="2"/>`;
    g += dot(c, circ.color || BLUE);
    if (circ.label) g += text(c[0] + 13, c[1] + 5, circ.label, 14, 'middle', circ.color || BLUE, '800');
  });
  (spec.customAngles || []).forEach(a => {
    g += angleArc(fit(a.v), fit(a.a), fit(a.b), a.label, a.r || 28);
  });
  (spec.interior || []).forEach(pt => {
    const p = fit(pt.xy);
    (pt.to || []).forEach((j, k) => {
      g += seg(p, pts[j], RED, 1.9);
      if (pt.labels && pt.labels[k]) {
        const m = [(p[0] + pts[j][0]) / 2, (p[1] + pts[j][1]) / 2];
        const n = norm(sub(pts[j], p));
        const side = (pt.labelSides && pt.labelSides[k]) || 1;
        g += pill(m[0] - n[1] * 17 * side, m[1] + n[0] * 17 * side, pt.labels[k], RED, m);
      }
    });
    (pt.projections || []).forEach(pr => {
      const q = fit(pr.xy);
      g += seg(p, q, BLUE, 1.6, '5 4') + rightMark(q, p, fit(pr.along), 11);
      if (pr.label) g += pill((p[0] + q[0]) / 2 + (pr.dx || 0), (p[1] + q[1]) / 2 + (pr.dy || 0), pr.label, BLUE, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    });
    g += dot(p) + text(p[0] + (pt.dx || -14), p[1] + (pt.dy || 16), pt.label, 15, 'middle', RED, '800');
  });
  g += vertexLabels(pts, spec.labels || [], centroid(pts));
  return svg(g, spec.caption, spec.w, spec.h);
}
function renderRect(spec) {
  const W = spec.w, H = spec.h;
  const model = [[0, H], [W, H], [W, 0], [0, 0]];
  const extra = [];
  if (spec.cutout) extra.push([W, H]);
  const fit = fitter(model.concat(extra), { x: 58, y: 34, w: 244, h: 176 });
  const pts = model.map(fit);
  let g = '';
  if (spec.cutout) {
    const c = spec.cutout; // {w,h,corner:'tr'}
    const shape = [[0, H], [W - c.w, H], [W - c.w, H - c.h], [W, H - c.h], [W, 0], [0, 0]].map(fit);
    g += poly(shape);
    const notch = [[W - c.w, H], [W, H], [W, H - c.h]].map(fit);
    g += `<polygon points="${ptsAttr(notch)}" fill="#ffffff" stroke="${RED}" stroke-width="1.8" stroke-dasharray="5 4"/>`;
    g += dim(fit([W - c.w, H]), fit([W, H]), c.wLabel || fmt(c.w), -1, 16);
    g += dim(fit([W, H - c.h]), fit([W, H]), c.hLabel || fmt(c.h), 1, 16);
  } else if (spec.cornerSquare) {
    g += poly(pts);
    const c = spec.cornerSquare;
    const sq = [[0, H], [c, H], [c, H - c], [0, H - c]].map(fit);
    g += poly(sq, '#bbf7d0', INK, 1.8);
    g += pill((sq[0][0] + sq[2][0]) / 2, (sq[0][1] + sq[2][1]) / 2, spec.cornerLabel || (fmt(c) + ' × ' + fmt(c)), '#15803d', [(sq[0][0] + sq[2][0]) / 2, (sq[0][1] + sq[2][1]) / 2]);
  } else {
    g += poly(pts, spec.fillColor || FILL);
  }
  if (spec.diagonal) {
    g += seg(pts[3], pts[1], RED, 2, spec.diagonalDashed ? '6 4' : '');
    if (spec.diagonalMidpoint) {
      const m = [(pts[3][0] + pts[1][0]) / 2, (pts[3][1] + pts[1][1]) / 2];
      g += dot(m) + pill(m[0], m[1] - 20, spec.diagonalMidpoint, RED, m);
    }
  }
  [0, 1, 2, 3].forEach(i => { g += rightMark(pts[i], pts[(i + 3) % 4], pts[(i + 1) % 4], 13); });
  if (spec.equalSides) [0, 1, 2, 3].forEach(i => {
    const a = pts[i], b = pts[(i + 1) % 4], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n = norm(sub(b, a));
    g += seg([m[0] - n[1] * 6, m[1] + n[0] * 6], [m[0] + n[1] * 6, m[1] - n[0] * 6], RED, 2);
  });
  g += dim(pts[3], pts[2], spec.wLabel || fmt(W), 1, 18);
  g += dim(pts[0], pts[3], spec.hLabel || fmt(H), 1, 18);
  if (spec.interior) {
    const p = fit(spec.interior.xy);
    pts.forEach((c, i) => {
      g += seg(p, c, RED, 1.9);
      if (spec.interior.labels && spec.interior.labels[i]) {
        const m = [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2];
        const n = norm(sub(c, p)), side = (spec.interior.labelSides || [])[i] || 1;
        g += pill(m[0] - n[1] * 17 * side, m[1] + n[0] * 17 * side, spec.interior.labels[i], RED, m);
      }
    });
    (spec.interior.projections || []).forEach(pr => {
      const q = fit(pr.xy);
      g += seg(p, q, BLUE, 1.6, '5 4') + rightMark(q, p, fit(pr.along), 11);
      if (pr.label) g += pill((p[0] + q[0]) / 2 + (pr.dx || 0), (p[1] + q[1]) / 2 + (pr.dy || 0), pr.label, BLUE, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    });
    g += dot(p, RED, 4.5) + text(p[0] - 15, p[1] + 18, spec.interior.label || 'P', 15, 'middle', RED, '800');
  }
  g += vertexLabels(pts, spec.labels || [], centroid(pts));
  return svg(g, spec.caption);
}
function renderCircle(spec) {
  const R = spec.r;
  const model = [[-R, -R], [R, R]];
  if (spec.tangent) model.push([R, R * 1.25], [R, -R * 1.25]);
  const fit = fitter(model, { x: 70, y: 26, w: 220, h: 196 });
  const c = fit([0, 0]), edge = fit([R, 0]);
  const rp = Math.abs(edge[0] - c[0]);
  let g = `<circle cx="${fmt(c[0])}" cy="${fmt(c[1])}" r="${fmt(rp)}" fill="${FILL}" stroke="${INK}" stroke-width="2.4"/>`;
  if (spec.inscribedSquare) {
    const sq = [[0, R], [R, 0], [0, -R], [-R, 0]].map(fit);
    g += poly(sq, 'rgba(254,243,199,0.75)');
    g += seg(sq[0], sq[2], RED, 2, '6 4');
    g += pill(c[0] + 58, c[1] - 58, 'diagonal = ' + fmt(2 * R), RED, c);
    g += vertexLabels(sq, spec.labels || [], c);
  }
  if (spec.chord) {
    const a = fit(spec.chord[0]), b = fit(spec.chord[1]);
    g += seg(a, b, RED, 2) + dot(a) + dot(b);
  }
  if (spec.sectorAngle) {
    const a = spec.sectorAngle * Math.PI / 180;
    const p1 = fit([R, 0]), p2 = fit([R * Math.cos(a), R * Math.sin(a)]);
    g += `<path d="M ${fmt(c[0])} ${fmt(c[1])} L ${fmt(p1[0])} ${fmt(p1[1])} A ${fmt(rp)} ${fmt(rp)} 0 0 0 ${fmt(p2[0])} ${fmt(p2[1])} Z" fill="rgba(254,243,199,0.8)" stroke="${RED}" stroke-width="2"/>`;
    g += angleArc(c, p1, p2, fmt(spec.sectorAngle) + '°', 30);
  }
  g += seg(c, edge, RED, 2.2) + dot(c) + dot(edge);
  g += pill((c[0] + edge[0]) / 2, c[1] - 19, spec.rLabel || ('r = ' + fmt(R)), RED, [(c[0] + edge[0]) / 2, c[1]]);
  if (spec.centerLabel) g += text(c[0] - 14, c[1] + 18, spec.centerLabel, 15, 'middle', INK, '800');
  if (spec.tangent) {
    const t1 = fit([R, R * 1.25]), t2 = fit([R, -R * 1.25]);
    g += seg(t1, t2, INK, 2.4) + rightMark(edge, c, t1) + pill(edge[0] + 36, edge[1] - 48, 'tangent', INK, edge);
  }
  return svg(g, spec.caption);
}
function renderCoordinate(spec) {
  const all = spec.points.map(p => p.xy).concat(spec.extra || []);
  const fit = fitter(all, { x: 56, y: 34, w: 248, h: 176 });
  const pts = spec.points.map(p => fit(p.xy));
  // axes through the origin when it is inside or near the data range
  const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  const x0 = Math.min(...xs, 0), x1 = Math.max(...xs, 0), y0 = Math.min(...ys, 0), y1 = Math.max(...ys, 0);
  let g = '';
  const step = spec.gridStep || 1;
  for (let x = Math.ceil(x0 / step) * step; x <= x1 + 1e-9; x += step) {
    const a = fit([x, y0]), b = fit([x, y1]);
    g += seg(a, b, GRID, 1);
    if (spec.tickLabels) g += text(a[0], a[1] + 16, fmt(x), 10.5, 'middle', '#5b7aa6', '600');
  }
  for (let y = Math.ceil(y0 / step) * step; y <= y1 + 1e-9; y += step) {
    const a = fit([x0, y]), b = fit([x1, y]);
    g += seg(a, b, GRID, 1);
    if (spec.tickLabels && y !== 0) g += text(a[0] - 10, a[1] + 4, fmt(y), 10.5, 'middle', '#5b7aa6', '600');
  }
  g += seg(fit([x0, 0]), fit([x1, 0]), INK, 2) + seg(fit([0, y0]), fit([0, y1]), INK, 2);
  g += text(fit([x1, 0])[0] + 12, fit([x1, 0])[1] + 5, 'x', 14, 'middle', INK, '800');
  g += text(fit([0, y1])[0] - 12, fit([0, y1])[1] - 4, 'y', 14, 'middle', INK, '800');
  if (spec.polygon) g += poly(spec.polygon.map(i => pts[i]), 'rgba(219,234,254,0.75)');
  (spec.segments || []).forEach(s => {
    g += seg(pts[s.a], pts[s.b], s.color || RED, 2.2, s.dash || '');
    if (s.label) g += pill((pts[s.a][0] + pts[s.b][0]) / 2, (pts[s.a][1] + pts[s.b][1]) / 2 - 18, s.label, s.color || RED, [(pts[s.a][0] + pts[s.b][0]) / 2, (pts[s.a][1] + pts[s.b][1]) / 2]);
  });
  spec.points.forEach((p, i) => {
    g += dot(pts[i]);
    const label = (p.label ? p.label + ' ' : '') + '(' + fmt(p.xy[0]) + ', ' + fmt(p.xy[1]) + ')';
    g += pill(pts[i][0] + (p.dx || 0), pts[i][1] + (p.dy || -22), label, INK, pts[i]);
  });
  return svg(g, spec.caption);
}
function renderGrid(spec) {
  const cols = spec.cols, rows = spec.rows;
  const fit = fitter([[0, 0], [cols, rows]], { x: 66, y: 30, w: 228, h: 188 });
  let g = '';
  (spec.shaded || []).forEach(([cx, cy]) => {
    const a = fit([cx, cy + 1]), b = fit([cx + 1, cy]);
    g += `<rect x="${fmt(a[0])}" y="${fmt(a[1])}" width="${fmt(b[0] - a[0])}" height="${fmt(b[1] - a[1])}" fill="#bbf7d0"/>`;
  });
  if (spec.pointsOnly) {
    for (let x = 0; x <= cols; x++) for (let y = 0; y <= rows; y++) g += dot(fit([x, y]), INK, 5);
  } else {
    for (let x = 0; x <= cols; x++) g += seg(fit([x, 0]), fit([x, rows]), INK, x === 0 || x === cols ? 2.2 : 1.2);
    for (let y = 0; y <= rows; y++) g += seg(fit([0, y]), fit([cols, y]), INK, y === 0 || y === rows ? 2.2 : 1.2);
  }
  if (spec.path) {
    const pp = spec.path.map(fit);
    g += `<polyline points="${ptsAttr(pp)}" fill="none" stroke="${RED}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  (spec.marks || []).forEach(m => {
    const p = fit(m.xy);
    if (m.star) g += text(p[0], p[1] + 7, '★', 22, 'middle', RED, '800');
    else if (m.cross) g += text(p[0], p[1] + 6, '×', 20, 'middle', RED, '800');
    else g += dot(p, RED, 5);
    if (m.label) g += pill(p[0] + (m.dx || 0), p[1] + (m.dy || -22), m.label, INK, p);
  });
  if (!spec.pointsOnly) {
    g += dim(fit([0, 0]), fit([cols, 0]), fmt(cols) + (spec.unit || ''), 1, 16);
    g += dim(fit([0, rows]), fit([0, 0]), fmt(rows) + (spec.unit || ''), 1, 16);
  }
  return svg(g, spec.caption);
}
function renderRegular(spec) {
  const n = spec.n, R = spec.radius || 1;
  const model = [];
  for (let i = 0; i < n; i++) {
    const a = Math.PI / 2 + i * 2 * Math.PI / n;
    model.push([R * Math.cos(a), R * Math.sin(a)]);
  }
  const fit = fitter(model, { x: 76, y: 26, w: 208, h: 196 });
  const pts = model.map(fit);
  let g = '';
  if (spec.circle) {
    const c = fit([0, 0]);
    g += `<circle cx="${fmt(c[0])}" cy="${fmt(c[1])}" r="${fmt(Math.abs(pts[0][1] - c[1]))}" fill="none" stroke="#94a9c7" stroke-width="1.6" stroke-dasharray="4 4"/>`;
  }
  g += poly(pts);
  if (spec.diagonals) {
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      g += seg(pts[i], pts[j], BLUE, 1.3);
    }
  }
  if (spec.starStep) {
    const order = [];
    let i = 0;
    do { order.push(pts[i]); i = (i + spec.starStep) % n; } while (i !== 0);
    order.push(pts[0]);
    g += `<polyline points="${ptsAttr(order)}" fill="none" stroke="${RED}" stroke-width="2.2" stroke-linejoin="round"/>`;
  }
  if (spec.sideLabel) g += dim(pts[0], pts[1], spec.sideLabel, -1, 16);
  g += vertexLabels(pts, spec.labels || [], centroid(pts));
  return svg(g, spec.caption);
}
function renderEllipse(spec) {
  const { a, b, center, foci, point } = spec;
  const model = [[center[0] - a, center[1] - b], [center[0] + a, center[1] + b], point, ...foci];
  const fit = fitter(model, { x: 52, y: 34, w: 256, h: 176 });
  const c = fit(center), ex = fit([center[0] + a, center[1]]), ey = fit([center[0], center[1] + b]);
  let g = seg(fit([center[0] - a - 1, 0]), fit([center[0] + a + 1, 0]), '#94a9c7', 1.4);
  g += `<ellipse cx="${fmt(c[0])}" cy="${fmt(c[1])}" rx="${fmt(Math.abs(ex[0] - c[0]))}" ry="${fmt(Math.abs(c[1] - ey[1]))}" fill="${FILL}" stroke="${INK}" stroke-width="2.4"/>`;
  foci.forEach((f, i) => {
    const p = fit(f);
    g += dot(p) + pill(p[0], p[1] + 28, 'focus (' + fmt(f[0]) + ', ' + fmt(f[1]) + ')', INK, p);
  });
  const pp = fit(point);
  g += dot(pp, BLUE, 4.5) + pill(pp[0] + 48, pp[1] - 8, '(' + fmt(point[0]) + ', ' + fmt(point[1]) + ')', BLUE, pp);
  g += seg(fit(foci[0]), pp, RED, 1.8, '5 4') + seg(fit(foci[1]), pp, RED, 1.8, '5 4');
  return svg(g, spec.caption);
}
function renderBox(spec) {
  // Isometric-style projection with one scale: x right, y up, z back.
  const { l, w, h } = spec;
  const proj = ([x, y, z]) => [x + 0.42 * z, y + 0.30 * z];
  const corners = {
    A: [0, 0, 0], B: [l, 0, 0], C: [l, h, 0], D: [0, h, 0],
    E: [0, 0, w], F: [l, 0, w], G: [l, h, w], H: [0, h, w],
  };
  const model = Object.values(corners).map(proj);
  const fit = fitter(model, { x: 62, y: 36, w: 236, h: 172 });
  const P = {};
  Object.entries(corners).forEach(([k, v]) => { P[k] = fit(proj(v)); });
  let g = poly([P.D, P.C, P.G, P.H], '#bfdbfe');
  g += poly([P.B, P.C, P.G, P.F], '#93c5fd');
  g += poly([P.A, P.B, P.C, P.D], FILL);
  [['E', 'F'], ['E', 'H'], ['A', 'E']].forEach(([a, b]) => { g += seg(P[a], P[b], INK, 1.6, '5 4'); });
  if (spec.diagonal) g += seg(P.A, P.G, RED, 2.2, '6 4');
  g += dim(P.A, P.B, spec.lLabel || fmt(l), 1, 16);
  g += dim(P.D, P.A, spec.hLabel || fmt(h), 1, 16);
  g += dim(P.B, P.F, spec.wLabel || fmt(w), -1, 16);
  if (spec.labels) g += vertexLabels([P.A, P.B, P.C, P.D, P.E, P.F, P.G, P.H], spec.labels, centroid(model.map(fit)));
  return svg(g, spec.caption);
}
function renderTriArray(spec) {
  const rows = spec.rows; // points per side
  const model = [];
  for (let r = 0; r < rows; r++) for (let i = 0; i <= r; i++) model.push([i - r / 2, -r * Math.sqrt(3) / 2]);
  const fit = fitter(model, { x: 84, y: 36, w: 192, h: 176 });
  let g = '';
  // faint triangular lattice
  const idx = (r, i) => model.slice(0, r * (r + 1) / 2).length + i;
  for (let r = 0; r < rows; r++) for (let i = 0; i <= r; i++) {
    const p = fit(model[idx(r, i)]);
    if (i < r) g += seg(p, fit(model[idx(r, i + 1)]), GRID, 1.4);
    if (r < rows - 1) {
      g += seg(p, fit(model[idx(r + 1, i)]), GRID, 1.4);
      g += seg(p, fit(model[idx(r + 1, i + 1)]), GRID, 1.4);
    }
  }
  model.forEach(p => { g += dot(fit(p), INK, 5); });
  g += pill(180, 224, model.length + ' points, neighbours 1 unit apart', INK, null, true);
  return svg(g, spec.caption);
}
function renderObtuseRegion(spec) {
  // Unit square, region x + y > 1 and x^2 + y^2 < 1 (obtuse triangles).
  const fit = fitter([[0, 0], [1, 1]], { x: 84, y: 30, w: 192, h: 192 });
  const O = fit([0, 0]), X = fit([1, 0]), Y = fit([0, 1]), T = fit([1, 1]);
  const r = Math.abs(X[0] - O[0]);
  let g = `<rect x="${fmt(Y[0])}" y="${fmt(Y[1])}" width="${fmt(r)}" height="${fmt(r)}" fill="#ffffff" stroke="${INK}" stroke-width="2.2"/>`;
  g += `<path d="M ${fmt(X[0])} ${fmt(X[1])} A ${fmt(r)} ${fmt(r)} 0 0 0 ${fmt(Y[0])} ${fmt(Y[1])} L ${fmt(X[0])} ${fmt(X[1])} Z" fill="rgba(187,247,208,0.85)" stroke="#15803d" stroke-width="2"/>`;
  g += seg(X, Y, RED, 2.2);
  g += pill((X[0] + Y[0]) / 2 + 40, (X[1] + Y[1]) / 2 + 34, 'x + y = 1', RED, [(X[0] + Y[0]) / 2, (X[1] + Y[1]) / 2]);
  g += pill(O[0] + r * 0.78, O[1] - r * 0.92, 'x² + y² = 1', '#15803d', [O[0] + r * 0.707, O[1] - r * 0.707]);
  g += text(O[0] - 12, O[1] + 18, '0', 13) + text(X[0] + 4, X[1] + 20, '1', 13) + text(Y[0] - 16, Y[1] + 4, '1', 13);
  g += text(T[0] + 16, T[1] + 4, '(1, 1)', 12);
  return svg(g, spec.caption);
}
function renderClock(spec) {
  const c = [180, 118], r = 80;
  let g = `<circle cx="${c[0]}" cy="${c[1]}" r="${r}" fill="#ffffff" stroke="${INK}" stroke-width="2.6"/>`;
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    const p1 = [c[0] + (r - 10) * Math.sin(a), c[1] - (r - 10) * Math.cos(a)];
    const p2 = [c[0] + r * Math.sin(a), c[1] - r * Math.cos(a)];
    g += seg(p1, p2, INK, i % 3 === 0 ? 3 : 1.6);
  }
  g += text(c[0], c[1] - r + 26, '12', 15, 'middle', INK, '800');
  const hand = (deg, len, width, color) => {
    const a = deg * Math.PI / 180;
    return seg(c, [c[0] + len * Math.sin(a), c[1] - len * Math.cos(a)], color, width);
  };
  g += hand(spec.hourDeg, 52, 5, INK) + hand(spec.minuteDeg, 74, 3.5, RED) + dot(c, INK, 5);
  if (spec.angleLabel) {
    const a1 = [c[0] + 34 * Math.sin(spec.hourDeg * Math.PI / 180), c[1] - 34 * Math.cos(spec.hourDeg * Math.PI / 180)];
    const a2 = [c[0] + 34 * Math.sin(spec.minuteDeg * Math.PI / 180), c[1] - 34 * Math.cos(spec.minuteDeg * Math.PI / 180)];
    g += angleArc(c, a1, a2, spec.angleLabel, 34);
  }
  return svg(g, spec.caption);
}
function renderTwoShapes(spec) {
  // Two rectangles/squares at one common scale (equal area/perimeter checks).
  const [s1, s2] = spec.shapes;
  const totalW = s1.w + s2.w + Math.max(s1.w, s2.w) * 0.35;
  const maxH = Math.max(s1.h, s2.h);
  const fit = fitter([[0, 0], [totalW, maxH]], { x: 44, y: 40, w: 272, h: 164 });
  const gap = Math.max(s1.w, s2.w) * 0.35;
  const r1 = [[0, s1.h], [s1.w, s1.h], [s1.w, 0], [0, 0]].map(fit);
  const x2 = s1.w + gap;
  const r2 = [[x2, s2.h], [x2 + s2.w, s2.h], [x2 + s2.w, 0], [x2, 0]].map(fit);
  let g = poly(r1) + poly(r2, FILL2);
  g += dim(r1[3], r1[2], s1.wLabel || fmt(s1.w), 1, 15);
  g += dim(r1[0], r1[3], s1.hLabel || fmt(s1.h), 1, 15);
  g += dim(r2[3], r2[2], s2.wLabel || fmt(s2.w), 1, 15);
  g += dim(r2[1], r2[2], s2.hLabel || fmt(s2.h), -1, 15);
  if (s1.diagonal) { g += seg(r1[3], r1[1], RED, 2); g += pill((r1[3][0] + r1[1][0]) / 2, (r1[3][1] + r1[1][1]) / 2 - 18, s1.diagonal, RED, [(r1[3][0] + r1[1][0]) / 2, (r1[3][1] + r1[1][1]) / 2]); }
  if (s2.diagonal) { g += seg(r2[3], r2[1], RED, 2); g += pill((r2[3][0] + r2[1][0]) / 2, (r2[3][1] + r2[1][1]) / 2 - 18, s2.diagonal, RED, [(r2[3][0] + r2[1][0]) / 2, (r2[3][1] + r2[1][1]) / 2]); }
  g += pill((r1[0][0] + r1[2][0]) / 2, r1[0][1] - 20, s1.name, INK, [(r1[0][0] + r1[2][0]) / 2, r1[0][1]]);
  g += pill((r2[0][0] + r2[2][0]) / 2, r2[0][1] - 20, s2.name, INK, [(r2[0][0] + r2[2][0]) / 2, r2[0][1]]);
  return svg(g, spec.caption);
}

function renderRollingCoin(spec) {
  const { w, h, r } = spec;
  const fit = fitter([[-2 * r, -2 * r], [w + 2 * r, h + 2 * r]], { x: 52, y: 30, w: 256, h: 188 });
  const rectPts = [[0, h], [w, h], [w, 0], [0, 0]].map(fit);
  const rounded = (off) => {
    const a = fit([-off, h + off]), b = fit([w + off, -off]);
    const rad = Math.abs(fit([off, 0])[0] - fit([0, 0])[0]);
    return `<rect x="${fmt(a[0])}" y="${fmt(a[1])}" width="${fmt(b[0] - a[0])}" height="${fmt(b[1] - a[1])}" rx="${fmt(rad)}" fill="none" stroke="${RED}" stroke-width="2"/>`;
  };
  let g = rounded(2 * r);
  g += `<g stroke-dasharray="6 4">${rounded(r).replace('stroke="' + RED + '"', 'stroke="' + BLUE + '"')}</g>`;
  g += poly(rectPts);
  const cc = fit([w + r / Math.SQRT2, h + r / Math.SQRT2]);
  const rp = Math.abs(fit([r, 0])[0] - fit([0, 0])[0]);
  g += `<circle cx="${fmt(cc[0])}" cy="${fmt(cc[1])}" r="${fmt(rp)}" fill="rgba(254,243,199,0.85)" stroke="${INK}" stroke-width="2.2"/>`;
  g += dot(cc, RED, 3.5) + pill(cc[0] - 6, cc[1] - rp - 16, 'coin r = ' + fmt(r), INK, cc);
  g += dim(rectPts[3], rectPts[2], fmt(w), 1, 15);
  g += dim(rectPts[0], rectPts[3], fmt(h), 1, 15);
  g += pill(180, 224, 'dashed: center path, red: outer edge', BLUE, null, true);
  return svg(g, spec.caption);
}
function renderTangentCircles(spec) {
  const { R, r, small } = spec;
  const dx = 2 * Math.sqrt(R * r);
  const centers = [[0, R, R], [dx, r, r], [2 * Math.sqrt(R * small), small, small]];
  const fit = fitter([[-R, 0], [dx + r, 2 * R]], { x: 40, y: 26, w: 280, h: 196 });
  let g = seg(fit([-R - 1, 0]), fit([dx + r + 1, 0]), INK, 2.4);
  centers.forEach(([x, y, rad], i) => {
    const c = fit([x, y]), e = fit([x + rad, y]);
    g += `<circle cx="${fmt(c[0])}" cy="${fmt(c[1])}" r="${fmt(Math.abs(e[0] - c[0]))}" fill="${i === 2 ? 'rgba(187,247,208,0.8)' : FILL}" stroke="${i === 2 ? '#15803d' : INK}" stroke-width="2.2"/>`;
    g += dot(c, RED, 3.5);
    g += pill(c[0], c[1] + Math.min(Math.abs(e[0] - c[0]) * 0.45, 30), i === 2 ? 'r = ' + fmt(small) : fmt(rad), i === 2 ? '#15803d' : INK, c);
  });
  return svg(g, spec.caption);
}
function cubeProjection(edge) {
  const proj = ([x, y, z]) => [x + 0.42 * z, y + 0.30 * z];
  const corners = [];
  for (const z of [0, edge]) for (const y of [0, edge]) for (const x of [0, edge]) corners.push([x, y, z]);
  // index: x + 2y + 4z bits scaled
  const C = (x, y, z) => [x, y, z];
  return { proj, C };
}
function renderSlicedCube(spec) {
  const e = spec.edge, d = spec.cut;
  const { proj } = cubeProjection(e);
  const corners = [];
  for (const z of [0, e]) for (const y of [0, e]) for (const x of [0, e]) corners.push([x, y, z]);
  const fit = fitter(corners.map(proj), { x: 70, y: 34, w: 220, h: 180 });
  const P = (p) => fit(proj(p));
  const edges = [];
  corners.forEach((c, i) => {
    [0, 1, 2].forEach(axis => {
      const n = c.slice(); n[axis] = n[axis] === 0 ? e : 0;
      const j = corners.findIndex(q => q.every((v, k) => v === n[k]));
      if (j > i) edges.push([c, n]);
    });
  });
  let g = '';
  edges.forEach(([a, b]) => {
    const t = d / e;
    const a2 = a.map((v, k) => v + (b[k] - v) * t);
    const b2 = b.map((v, k) => v + (a[k] - v) * t);
    g += seg(P(a2), P(b2), INK, 2);
  });
  corners.forEach(c => {
    const tri = [0, 1, 2].map(axis => {
      const p = c.slice();
      p[axis] += (c[axis] === 0 ? d : -d);
      return P(p);
    });
    g += poly(tri, 'rgba(187,247,208,0.85)', '#15803d', 1.8);
  });
  g += pill(180, 224, 'green: 8 corner cuts, ' + fmt(d) + ' along each edge', '#15803d', null, true);
  return svg(g, spec.caption);
}
function renderCubeSection(spec) {
  const e = spec.edge;
  const { proj } = cubeProjection(e);
  const corners = [];
  for (const z of [0, e]) for (const y of [0, e]) for (const x of [0, e]) corners.push([x, y, z]);
  const fit = fitter(corners.map(proj), { x: 70, y: 34, w: 220, h: 180 });
  const P = (p) => fit(proj(p));
  let g = '';
  corners.forEach((c, i) => {
    [0, 1, 2].forEach(axis => {
      const n = c.slice(); n[axis] = n[axis] === 0 ? e : 0;
      const j = corners.findIndex(q => q.every((v, k) => v === n[k]));
      if (j > i) g += seg(P(c), P(n), '#7d97bd', 1.8);
    });
  });
  // Six edge midpoints in the plane x + y + z = 3e/2, in order.
  const mids = [
    [e, e / 2, 0], [e, 0, e / 2], [e / 2, 0, e],
    [0, e / 2, e], [0, e, e / 2], [e / 2, e, 0],
  ];
  g += poly(mids.map(P), 'rgba(187,247,208,0.65)', '#15803d', 2.6);
  mids.forEach(m => { g += dot(P(m), '#15803d', 4); });
  g += pill(180, 224, 'hexagon through the six edge midpoints', '#15803d', null, true);
  return svg(g, spec.caption);
}
function renderGeometryDiagram(spec) {
  if (!spec || !spec.kind) return '';
  switch (spec.kind) {
    case 'polygon': return renderPolygon(spec);
    case 'rect': return renderRect(spec);
    case 'circle': return renderCircle(spec);
    case 'coordinate': return renderCoordinate(spec);
    case 'grid': return renderGrid(spec);
    case 'regular': return renderRegular(spec);
    case 'ellipse': return renderEllipse(spec);
    case 'box': return renderBox(spec);
    case 'triArray': return renderTriArray(spec);
    case 'obtuseRegion': return renderObtuseRegion(spec);
    case 'clock': return renderClock(spec);
    case 'twoShapes': return renderTwoShapes(spec);
    case 'rollingCoin': return renderRollingCoin(spec);
    case 'tangentCircles': return renderTangentCircles(spec);
    case 'slicedCube': return renderSlicedCube(spec);
    case 'cubeSection': return renderCubeSection(spec);
    default: return '';
  }
}

/* ---------- exact inference ---------- */
const clean = (s) => String(s || '').replace(/\$/g, ' ').replace(/\\dfrac/g, ' ').replace(/\\sqrt\{(\d+(?:\.\d+)?)\}/g, '√$1').replace(/\\[a-zA-Z]+/g, ' ');
function isGeometry(p) {
  const topic = String((p && (p.topic || p.skill)) || '');
  if (/^geometry\b/i.test(topic)) return true;
  if (topic) return false; // a named non-geometry topic is not geometry
  const prompt = clean(p && p.prompt);
  if (/\b(bar graph|line graph|pictograph)\b/i.test(prompt)) return false;
  // Contest/POTW rows carry no topic: require a real geometric object
  // together with a measurement or figure relationship.
  const object = /\b(triangle|square|rectangle|circle|polygon|hexagon|pentagon|octagon|trapezoid|parallelogram|rhombus|cube|prism|cylinder|cone|sphere|ellipse|diagonal|hypotenuse|chord|tangent|sector|radius|diameter|perimeter|circumference)\b/i;
  const measure = /\b(area|perimeter|angle|length|side|radius|diameter|distance|volume|surface|degrees|inscribed|tangent|parallel|perpendicular|midpoint|vertex|vertices|corner)\b/i;
  return object.test(prompt) && measure.test(prompt);
}
const num = (s) => Number(String(s).replace(/,/g, ''));
function triangleFromSides(a, b, c) {
  // sides: a = BC opposite A, b = CA opposite B, c = AB opposite C.
  // Place B at origin, C on the x-axis; A from the two distances.
  const x = (c * c - b * b + a * a) / (2 * a);
  const y2 = c * c - x * x;
  if (y2 <= 0) return null;
  return { A: [x, Math.sqrt(y2)], B: [0, 0], C: [a, 0] };
}
function triangleFromAngles(degA, degB, degC) {
  // Base BC = 1; A at the intersection of the two base rays.
  const b = degB * Math.PI / 180, c = degC * Math.PI / 180;
  const t = Math.tan(c) / (Math.tan(b) + Math.tan(c));
  return { A: [t, t * Math.tan(b)], B: [0, 0], C: [1, 0] };
}
function exactSpec(p) {
  const promptRaw = String((p && p.prompt) || '');
  const solRaw = String((p && (p.working || p.solution)) || '');
  const prompt = clean(promptRaw), sol = clean(solRaw);
  const all = prompt + ' ' + sol;

  // Clock-face lamps: the lit set is stated in the solution, so draw
  // exactly those lamps as the polygon vertices on the unit circle,
  // with the unlit hour marks shown hollow. A bare circle would be
  // unrelated to this problem, so never fall through to one.
  if (/lamp at each of the 12 hour marks/i.test(prompt)) {
    const litM = sol.match(/lit lamps are\s*(\d[\d,\s]*\d)/i);
    if (!litM) return null;
    const lit = litM[1].split(',').map(v => num(v.trim())).filter(v => v >= 1 && v <= 12);
    if (lit.length < 3) return null;
    const at = (h) => { const a = Math.PI / 2 - (h % 12) * Math.PI / 6; return [Math.cos(a), Math.sin(a)]; };
    const ordered = lit.slice().sort((x, y) => (x % 12) - (y % 12));
    return { kind: 'polygon', points: ordered.map(at), labels: ordered.map(String),
      extraPoints: [[-1.18, -1.18], [1.18, 1.18]],
      circles: [{ xy: [0, 0], r: 1, label: '' }],
      caption: 'Lit lamps ' + ordered.join(', ') + ' form the polygon, radius 1' };
  }

  // Ellipse from foci and a point on it: a from focal distances.
  let m = prompt.match(/ellipse has foci at \(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\) and \(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\) and passes through \(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/i);
  if (m) {
    const f1 = [num(m[1]), num(m[2])], f2 = [num(m[3]), num(m[4])], pt = [num(m[5]), num(m[6])];
    const d = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1]);
    const a = (d(pt, f1) + d(pt, f2)) / 2;
    const center = [(f1[0] + f2[0]) / 2, (f1[1] + f2[1]) / 2];
    const cf = d(center, f1);
    const b = Math.sqrt(Math.max(a * a - cf * cf, 0));
    if (f1[1] === f2[1] && b > 0) {
      return { kind: 'ellipse', a, b, center, foci: [f1, f2], point: pt,
        caption: 'Ellipse through (' + fmt(pt[0]) + ', ' + fmt(pt[1]) + '), semi-axes ' + fmt(a) + ' and ' + fmt(b) };
    }
  }
  // Obtuse-triangle probability region in the unit square.
  if (/segments of lengths x, y, and 1 form an obtuse triangle/i.test(prompt)) {
    return { kind: 'obtuseRegion', caption: 'Shaded: x + y > 1 and x² + y² < 1' };
  }
  // Opposite face of a right-angled tetrahedron: exact face sides.
  m = prompt.match(/three edges of lengths ([\d.]+), ([\d.]+), and ([\d.]+) meet at right angles/i);
  if (m) {
    const [x, y, z] = [num(m[1]), num(m[2]), num(m[3])];
    const s1 = Math.hypot(x, y), s2 = Math.hypot(x, z), s3 = Math.hypot(y, z);
    const t = triangleFromSides(s3, s2, s1);
    if (t) return { kind: 'polygon', points: [t.A, t.C, t.B], labels: ['', '', ''],
      dims: [
        { a: 1, b: 2, label: fmt(s3) === fmt(Math.round(s3)) ? fmt(s3) : '√' + fmt(x * x + z * z) },
        { a: 0, b: 1, label: '√' + fmt(y * y + z * z) },
        { a: 2, b: 0, label: '√' + fmt(x * x + y * y), side: -1 },
      ],
      caption: 'Face opposite the corner, sides from Pythagoras' };
  }
  // Triangular array of points.
  m = prompt.match(/(\d+) points below form a triangular array/i);
  if (m) {
    const total = num(m[1]);
    let rows = 1;
    while (rows * (rows + 1) / 2 < total) rows++;
    if (rows * (rows + 1) / 2 === total) {
      return { kind: 'triArray', rows, caption: 'Triangular array, ' + rows + ' points on each side' };
    }
  }
  // Square with an interior point at known corner distances.
  m = prompt.match(/square with side length\s*([\d.]+)/i);
  if (m && /\bpoint\s+P\b/i.test(prompt) && /PA\s*=/.test(prompt)) {
    const side = num(m[1]);
    const dist = (name) => {
      const re = new RegExp(name + '\\s*=\\s*(√)?\\s*(\\d+(?:\\.\\d+)?)');
      const mm = prompt.match(re) || sol.match(re);
      if (!mm) return null;
      return { sq: mm[1] ? num(mm[2]) : num(mm[2]) ** 2, label: name + ' = ' + (mm[1] ? '√' + mm[2] : mm[2]) };
    };
    const d = ['PA', 'PB', 'PC', 'PD'].map(dist);
    if (d[0] && d[1]) {
      const a = (side * side + d[0].sq - d[1].sq) / (2 * side);
      const b2 = d[0].sq - a * a;
      if (a > 0 && a < side && b2 > 0) {
        const b = Math.sqrt(b2);
        return { kind: 'rect', w: side, h: side, equalSides: true,
          labels: ['A', 'B', 'C', 'D'],
          wLabel: 'side ' + fmt(side), hLabel: fmt(side),
          interior: { xy: [a, side - b], label: 'P',
            labels: d.map((v, i) => v ? v.label : 'P' + 'ABCD'[i]),
            labelSides: [1, -1, 1, -1],
            projections: [
              { xy: [0, side - b], along: [0, side], label: 'a = ' + fmt(a), dx: -6, dy: -16 },
              { xy: [a, side], along: [side, side], label: 'b = ' + fmt(b), dx: 26, dy: 0 },
            ] },
          caption: 'Square ABCD, side ' + fmt(side) + ', P inside at its true spot' };
      }
    }
  }
  // Triangle angles in a ratio: draw the true angles.
  m = prompt.match(/triang\w*[^.]*angles in the ratio\s*([\d.]+)\s*:\s*([\d.]+)\s*:\s*([\d.]+)/i);
  if (m) {
    const parts = [num(m[1]), num(m[2]), num(m[3])];
    const unit = 180 / (parts[0] + parts[1] + parts[2]);
    const angs = parts.map(v => v * unit);
    // Largest angle at the apex for readability; keep ratio order B, A, C.
    const t = triangleFromAngles(angs[2], angs[0], angs[1]);
    return { kind: 'polygon', points: [t.A, t.C, t.B], labels: ['', '', ''],
      angles: [
        { at: 0, label: fmt(angs[2]) + '°', r: 30 },
        { at: 1, label: fmt(angs[1]) + '°', r: 30 },
        { at: 2, label: fmt(angs[0]) + '°', r: 30 },
      ],
      caption: 'Angles ' + angs.map(v => fmt(v) + '°').join(', ') + ' in the ratio ' + parts.join(' : ') };
  }
  // Named triangle with all three sides given.
  m = prompt.match(/triangle ABC has AB\s*=\s*([\d.]+),\s*BC\s*=\s*([\d.]+),\s*and CA\s*=\s*([\d.]+)/i);
  if (m) {
    const c = num(m[1]), a = num(m[2]), b = num(m[3]);
    const t = triangleFromSides(a, b, c);
    if (t) {
      const spec = { kind: 'polygon', points: [t.A, t.C, t.B], labels: ['A', 'C', 'B'],
        dims: [
          { a: 2, b: 1, label: 'BC = ' + fmt(a) },
          { a: 0, b: 1, label: 'CA = ' + fmt(b) },
          { a: 2, b: 0, label: 'AB = ' + fmt(c), side: -1 },
        ],
        caption: 'Triangle ABC drawn to scale' };
      if (/inscribed circle|incenter/i.test(prompt)) {
        // Incenter from side-length weights, incircle radius = area / s.
        const s = (a + b + c) / 2;
        const area = Math.sqrt(s * (s - a) * (s - b) * (s - c));
        const r = area / s;
        const I = [(a * t.A[0] + b * t.B[0] + c * t.C[0]) / (a + b + c),
                   (a * t.A[1] + b * t.B[1] + c * t.C[1]) / (a + b + c)];
        spec.interior = [{ xy: I, label: 'I', to: [0], labels: ['AI'], labelSides: [1] }];
        spec.circles = [{ xy: I, r, label: '' }];
        spec.extraPoints = [[I[0] - r, I[1] - r], [I[0] + r, I[1] + r]];
        spec.caption = 'Triangle ABC with incenter I, inradius ' + fmt(r);
        if (/excenter|tangent to side BC and to the extensions/i.test(prompt)) {
          const J = [(-a * t.A[0] + b * t.B[0] + c * t.C[0]) / (-a + b + c),
                     (-a * t.A[1] + b * t.B[1] + c * t.C[1]) / (-a + b + c)];
          const rEx = area / (s - a);
          spec.circles.push({ xy: J, r: rEx, label: 'J', color: RED });
          spec.extraPoints.push([J[0] - rEx, J[1] - rEx], [J[0] + rEx, J[1] + rEx]);
          spec.segments = [
            { aXY: t.B, bXY: [t.B[0] + (t.B[0] - t.A[0]) * 0.9, t.B[1] + (t.B[1] - t.A[1]) * 0.9], color: BLUE, dash: '5 4' },
            { aXY: t.C, bXY: [t.C[0] + (t.C[0] - t.A[0]) * 0.9, t.C[1] + (t.C[1] - t.A[1]) * 0.9], color: BLUE, dash: '5 4' },
            { aXY: I, bXY: J, color: RED, dash: '6 4', label: 'IJ', labelSide: 1 },
          ];
          spec.caption = 'Incenter I and excenter J with both circles drawn';
        }
      }
      return spec;
    }
  }
  // Right triangle legs, including east-then-north routes.
  m = prompt.match(/right triangle has legs\s*([\d.]+)\s*and\s*([\d.]+)/i)
    || prompt.match(/travels\s*([\d.]+) blocks east, and then travels\s*([\d.]+) blocks north/i);
  if (m && /square inscribed|tangent to the legs|circle/i.test(prompt)) m = null;
  if (m) {
    const east = /blocks east/i.test(prompt);
    const legX = num(m[1]), legY = num(m[2]);
    const hyp = Math.hypot(legX, legY);
    return { kind: 'polygon', points: [[0, 0], [legX, 0], [legX, legY]], labels: ['', '', ''],
      fill: false,
      segments: east
        ? [{ a: 0, b: 1, color: BLUE, label: fmt(legX) + ' east', labelSide: -1 },
           { a: 1, b: 2, color: BLUE, label: fmt(legY) + ' north', labelSide: 1 },
           { a: 2, b: 0, color: RED, dash: '6 4', label: fmt(hyp) + ' straight', labelSide: -1 }]
        : [{ a: 0, b: 1, color: INK, label: fmt(legX), labelSide: -1 },
           { a: 1, b: 2, color: INK, label: fmt(legY), labelSide: 1 },
           { a: 2, b: 0, color: RED, label: 'hypotenuse ' + fmt(hyp), labelSide: -1 }],
      rightAngles: [1],
      caption: east ? 'East then north; dashed line is the direct distance' : 'Right triangle, legs ' + fmt(legX) + ' and ' + fmt(legY) };
  }
  // Square and rectangle compared (same area or same perimeter):
  // dimensions of both are stated in the solution.
  m = sol.match(/square[^.]*side\s*(?:is\s*)?([\d.]+)[^.]*rectangle[^.]*([\d.]+)\s*(?:cm\s*)?(?:by|×|x)\s*([\d.]+)/i)
    || sol.match(/rectangle is\s*([\d.]+)\s*(?:cm\s*)?(?:by|×|x)\s*([\d.]+)[^.]*square[^.]*side\s*(?:is\s*)?([\d.]+)/i);
  if (m && /square and a rectangle|square has the same|same area|same perimeter/i.test(prompt)) {
    let side, rw, rh;
    if (/rectangle is/i.test(m[0])) { rw = num(m[1]); rh = num(m[2]); side = num(m[3]); }
    else { side = num(m[1]); rw = num(m[2]); rh = num(m[3]); }
    return { kind: 'twoShapes',
      shapes: [
        { w: side, h: side, name: 'square', wLabel: fmt(side), hLabel: fmt(side) },
        { w: Math.max(rw, rh), h: Math.min(rw, rh), name: 'rectangle', wLabel: fmt(Math.max(rw, rh)), hLabel: fmt(Math.min(rw, rh)) },
      ],
      caption: 'Both shapes at the same scale' };
  }
  m = prompt.match(/square has a side length of\s*([\d.]+)[^.]*rectangle is\s*([\d.]+)\s*long/i);
  if (m && /same perimeter|same area/i.test(prompt)) {
    const wm = sol.match(/width is[^.]*=\s*([\d.]+)/i) || sol.match(/width is\s*([\d.]+)/i);
    if (wm) {
      const side = num(m[1]), rw = num(m[2]), rh = num(wm[1]);
      return { kind: 'twoShapes',
        shapes: [
          { w: side, h: side, name: 'square', wLabel: fmt(side), hLabel: fmt(side) },
          { w: Math.max(rw, rh), h: Math.min(rw, rh), name: 'rectangle', wLabel: fmt(Math.max(rw, rh)), hLabel: fmt(Math.min(rw, rh)) },
        ],
        caption: 'Both shapes at the same scale' };
    }
  }

  // Rolling coin around a rectangle.
  m = prompt.match(/coin of radius\s*([\d.]+) rolls[^.]*around the outside of a\s*([\d.]+)\s*[×x]\s*([\d.]+) rectangle/i);
  if (m) return { kind: 'rollingCoin', r: num(m[1]), w: num(m[2]), h: num(m[3]),
    caption: 'Coin rolling around the ' + m[2] + ' by ' + m[3] + ' rectangle' };
  // Two tangent circles on a line with a small circle in the gap.
  m = prompt.match(/two circles of radii\s*([\d.]+) and\s*([\d.]+) are tangent to each other and both tangent to a line/i);
  if (m) {
    const R = Math.max(num(m[1]), num(m[2])), r = Math.min(num(m[1]), num(m[2]));
    const small = 1 / (1 / Math.sqrt(R) + 1 / Math.sqrt(r)) ** 2;
    return { kind: 'tangentCircles', R, r, small: Math.round(small * 100) / 100,
      caption: 'Small circle in the gap, tangent to both circles and the line' };
  }
  // Cube with corners sliced off.
  m = prompt.match(/cube with edge\s*([\d.]+) has each of its 8 corners sliced off[^.]*distance\s*([\d.]+) from that corner/i);
  if (m) return { kind: 'slicedCube', edge: num(m[1]), cut: num(m[2]),
    caption: 'Cube of edge ' + m[1] + ' with all 8 corners sliced off' };
  // Regular hexagon cross-section of a cube.
  m = prompt.match(/plane cuts a cube with edge length\s*([\d.]+) through the midpoints of six of its edges/i);
  if (m) return { kind: 'cubeSection', edge: num(m[1]),
    caption: 'Cross-section of the cube is a regular hexagon' };
  // Array of points (not cells).
  m = prompt.match(/(\d+)\s*[×x]\s*(\d+) array of points/i);
  if (m) return { kind: 'grid', cols: num(m[1]) - 1, rows: num(m[2]) - 1, pointsOnly: true,
    caption: m[1] + ' by ' + m[2] + ' array of points, 1 unit apart' };
  // Triangle sides in arithmetic progression, shortest and longest given.
  m = prompt.match(/angles of a triangle form an arithmetic progression[^.]*shortest side has length\s*([\d.]+) and its longest side has length\s*([\d.]+)/i);
  if (m) {
    const lo = num(m[1]), hi = num(m[2]);
    const midM = sol.match(/middle side is\s*([\d.]+)/i) || sol.match(/side\s*([\d.]+)\s*is opposite the 60/i);
    const mid = midM ? num(midM[1]) : null;
    if (mid) {
      const t = triangleFromSides(hi, lo, mid);
      if (t) return { kind: 'polygon', points: [t.A, t.C, t.B], labels: ['', '', ''],
        dims: [
          { a: 2, b: 1, label: fmt(hi) },
          { a: 0, b: 1, label: fmt(lo) },
          { a: 2, b: 0, label: fmt(mid) + ' opposite 60°', side: -1 },
        ],
        caption: 'Sides ' + fmt(lo) + ', ' + fmt(mid) + ', ' + fmt(hi) + ' drawn to scale' };
    }
  }
  // Folded square: B reflected across AE, segment B'D drawn.
  m = prompt.match(/square ABCD has side length\s*([\d.]+), and E is the point on BC with BE\s*=\s*([\d.]+)/i);
  if (m) {
    const side = num(m[1]), be = num(m[2]);
    const A = [0, 0], B = [side, 0], C = [side, side], D = [0, side], E = [side, be];
    // Reflect B across line AE.
    const ux = E[0] - A[0], uy = E[1] - A[1];
    const t = ((B[0] - A[0]) * ux + (B[1] - A[1]) * uy) / (ux * ux + uy * uy);
    const foot = [A[0] + t * ux, A[1] + t * uy];
    const Bp = [2 * foot[0] - B[0], 2 * foot[1] - B[1]];
    return { kind: 'polygon', points: [D, C, B, A], labels: ['D', 'C', 'B', 'A'],
      extraPoints: [E, Bp],
      segments: [
        { aXY: A, bXY: E, color: BLUE, label: 'fold line AE', labelSide: -1 },
        { aXY: Bp, bXY: D, color: RED, dash: '6 4', label: "B′D", labelSide: 1, dotA: true },
        { aXY: B, bXY: E, color: RED, label: 'BE = ' + fmt(be), labelSide: 1 },
      ],
      dims: [{ a: 3, b: 2, label: 'side ' + fmt(side) }],
      caption: "B folds to B′ inside the square; dashed segment is B′D" };
  }
  // Regular pentagon with interior equilateral triangle point F.
  if (/ABCDE is a regular pentagon, and F is the point inside it for which triangle ABF is equilateral/i.test(prompt)) {
    const pts = [];
    for (let i = 0; i < 5; i++) {
      const a = Math.PI / 2 - i * 2 * Math.PI / 5;
      pts.push([Math.cos(a), Math.sin(a)]);
    }
    const [A, B, C, D, E] = pts;
    const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    const side = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const inward = norm(sub([0, 0], mid));
    const F = add(mid, mul(inward, side * Math.sqrt(3) / 2));
    return { kind: 'polygon', points: pts, labels: ['A', 'B', 'C', 'D', 'E'],
      extraPoints: [F],
      segments: [
        { aXY: A, bXY: F, color: BLUE }, { aXY: B, bXY: F, color: BLUE },
        { aXY: F, bXY: E, color: RED, dotA: true }, { aXY: F, bXY: D, color: RED },
      ],
      customAngles: [{ v: F, a: E, b: D, label: 'angle EFD', r: 30 }],
      caption: 'F inside the pentagon, triangle ABF equilateral' };
  }
  // Rectangles with integer diagonal, both drawn at one scale.
  m = sol.match(/(\d+) squared plus (\d+) squared is \d+, which is (\d+) squared, and (\d+) squared plus (\d+) squared is \d+, which is (\d+) squared/i);
  if (m && /diagonal of whole-number length/i.test(prompt)) {
    return { kind: 'twoShapes',
      shapes: [
        { w: num(m[1]), h: num(m[2]), name: m[1] + ' by ' + m[2], diagonal: fmt(num(m[3])) },
        { w: num(m[4]), h: num(m[5]), name: m[4] + ' by ' + m[5], diagonal: fmt(num(m[6])) },
      ],
      caption: 'Both rectangles at the same scale, diagonals marked' };
  }
  // Rectangle with both dimensions stated.
  m = prompt.match(/rectangle[^.]*?([\d.]+)\s*(?:meters?|cm|m|km|units?)?\s*(?:long|by|×|x)\s*(?:and\s*)?([\d.]+)\s*(?:meters?|cm|m|km|units?)?\s*(?:wide)?/i)
    || prompt.match(/rectangular[^.]*?([\d.]+)\s*(?:meters?|cm|m|km)\s+long and\s+([\d.]+)\s*(?:meters?|cm|m|km)\s+wide/i);
  if (m && !/cut out|pond|flower|inside|trail|diagonal|square|triangle|circle|path|border|same (area|perimeter)|grid|stamps|tiling|domino/i.test(prompt)) {
    const w = num(m[1]), h = num(m[2]);
    if (w > 0 && h > 0) {
      return { kind: 'rect', w: Math.max(w, h), h: Math.min(w, h),
        wLabel: fmt(Math.max(w, h)), hLabel: fmt(Math.min(w, h)),
        caption: 'Rectangle ' + fmt(Math.max(w, h)) + ' by ' + fmt(Math.min(w, h)) + ', drawn to scale' };
    }
  }
  // Rectangle solved in the working: width and length values stated.
  m = sol.match(/width is\s*([\d.]+)[^.]*length is\s*([\d.]+)/i)
    || sol.match(/length is\s*([\d.]+)[^.]*width is\s*([\d.]+)/i);
  if (m && /rectangle/i.test(prompt) && !/square|triangle|circle|pond|flower|inside|cut|path|border|same (area|perimeter)/i.test(prompt)) {
    let w, l;
    if (/^width/i.test(m[0])) { w = num(m[1]); l = num(m[2]); } else { l = num(m[1]); w = num(m[2]); }
    return { kind: 'rect', w: l, h: w, wLabel: fmt(l), hLabel: fmt(w),
      caption: 'Length ' + fmt(l) + ', width ' + fmt(w) + ', drawn to scale' };
  }
  // Square with a corner cut out.
  m = prompt.match(/square with side\s*([\d.]+)[^.]*smaller square with side\s*([\d.]+)\s*(?:cm|m)?\s*cut out/i);
  if (m) {
    return { kind: 'rect', w: num(m[1]), h: num(m[1]), equalSides: true,
      wLabel: 'side ' + fmt(num(m[1])), hLabel: fmt(num(m[1])),
      cutout: { w: num(m[2]), h: num(m[2]), wLabel: 'cut ' + fmt(num(m[2])), hLabel: fmt(num(m[2])) },
      caption: 'Dashed corner is the cut-out square' };
  }
  // Circle with radius or diameter; square inscribed in a circle.
  m = prompt.match(/circle of radius\s*([\d.]+)/i) || prompt.match(/circular[^.]*radius\s*([\d.]+)/i);
  if (m) {
    const r = num(m[1]);
    if (/square is drawn inside a circle|square inscribed/i.test(prompt)) {
      return { kind: 'circle', r, inscribedSquare: true, rLabel: 'r = ' + fmt(r),
        caption: 'Square corners on the circle; diagonal is the diameter' };
    }
    if (/quarter|sector|tangent|inscribed|square|triangle|lamp|clock|roll|overlap|shaded|chord|arc|polygon|inside|outside|minus|corner/i.test(prompt)) return null;
    return { kind: 'circle', r, rLabel: 'r = ' + fmt(r), caption: 'Circle of radius ' + fmt(r) };
  }
  m = prompt.match(/circle[^.]*diameter\s*([\d.]+)/i);
  if (m && !/quarter|sector|tangent|inscribed|square|triangle|lamp|clock|roll|overlap|shaded|chord|arc|polygon|inside|outside|minus|corner/i.test(prompt)) return { kind: 'circle', r: num(m[1]) / 2, rLabel: 'r = ' + fmt(num(m[1]) / 2), caption: 'Diameter ' + fmt(num(m[1])) };
  // Coordinate segment between two named points.
  m = prompt.match(/segment from \(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\) to \(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/i);
  if (m) {
    const a = [num(m[1]), num(m[2])], b = [num(m[3]), num(m[4])];
    const step = Math.max(1, Math.round(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / 6));
    return { kind: 'coordinate', gridStep: step, tickLabels: true,
      points: [{ xy: a, dy: 26 }, { xy: b, dy: -20 }],
      segments: [{ a: 0, b: 1 }],
      caption: 'Segment drawn on a true coordinate grid' };
  }
  // Regular polygon, optionally with all diagonals or a star step.
  m = prompt.match(/regular (pentagon|hexagon|heptagon|octagon|nonagon|decagon|dodecagon|(\d+)-gon)/i);
  if (m && /hexagram|star|central|intersection|chosen|probability|isosceles|point inside|equilateral/i.test(prompt)) m = null;
  if (m) {
    const names = { pentagon: 5, hexagon: 6, heptagon: 7, octagon: 8, nonagon: 9, decagon: 10, dodecagon: 12 };
    const n = m[2] ? num(m[2]) : names[m[1].toLowerCase()];
    const sideM = prompt.match(/side length\s*([\d.]+)/i);
    return { kind: 'regular', n, circle: /inscribed|vertices.*circle|around a circle/i.test(prompt),
      diagonals: /all .*diagonals|diagonals.*drawn/i.test(prompt),
      sideLabel: sideM ? 'side ' + sideM[1] : '',
      labels: /ABCDE/.test(prompt) ? ['A', 'B', 'C', 'D', 'E'] : [],
      caption: 'Regular ' + n + '-gon, all sides and angles equal' };
  }
  // Lattice grid with a marked point whose position is stated.
  m = prompt.match(/(\d+)\s*[×x]\s*(\d+)\s*grid/i);
  if (m && /bottom left|bottom-left/i.test(prompt)) {
    const cols = num(m[1]), rows = num(m[2]);
    const marks = [
      { xy: [0, 0], label: 'start', dy: 24 },
      { xy: [cols, rows], label: 'finish', dy: -20 },
    ];
    const dotM = prompt.match(/dot marked\s*(\d+)\s*square[s]?\s*right and\s*(\d+)\s*square[s]?\s*up/i);
    if (dotM) marks.push({ xy: [num(dotM[1]), num(dotM[2])], label: 'must pass here', dx: 52, dy: -6 });
    else if (/star in the middle/i.test(prompt) && cols % 2 === 0 && rows % 2 === 0) {
      marks.push({ xy: [cols / 2, rows / 2], star: true, label: 'star', dx: 40, dy: -8 });
    } else if (/must pass|marked|blocked|×/i.test(prompt)) {
      return null; // marked positions come from a figure we cannot see
    }
    return { kind: 'grid', cols, rows, marks,
      caption: fmt(cols) + ' by ' + fmt(rows) + ' grid, moves right or up' };
  }
  // Box / prism with all three dimensions.
  m = prompt.match(/([\d.]+)\s*(?:cm|m)?\s*long,\s*([\d.]+)\s*(?:cm|m)?\s*wide,\s*and\s*([\d.]+)\s*(?:cm|m)?\s*(?:high|tall)/i);
  if (m) {
    return { kind: 'box', l: num(m[1]), w: num(m[2]), h: num(m[3]),
      caption: 'Box ' + m[1] + ' by ' + m[2] + ' by ' + m[3] + ', drawn to scale' };
  }
  // Clock hands at a stated time.
  m = prompt.match(/at exactly\s*(\d+):00/i);
  if (m && /clock|hands/i.test(prompt)) {
    const hour = num(m[1]) % 12;
    return { kind: 'clock', hourDeg: hour * 30, minuteDeg: 0,
      angleLabel: hour === 3 || hour === 9 ? '90°' : '',
      caption: 'Clock at ' + m[1] + ':00' };
  }
  return null;
}
/* Stored diagrams known to misdraw their problem are replaced by the
   exact construction above. Signatures are prompt phrases, never
   problem numbers, so the fix follows the mathematics. */
function overridesStored(p) {
  const prompt = clean(p && p.prompt);
  return /angles in the ratio/i.test(prompt)
    || /ellipse has foci/i.test(prompt)
    || /form an obtuse triangle/i.test(prompt)
    || /meet at right angles to each other/i.test(prompt)
    || /blocks east, and then travels/i.test(prompt)
    || /square and a rectangle have the same (area|perimeter)/i.test(prompt)
    || /smaller square with side [\d.]+\s*(?:cm|m)?\s*cut out/i.test(prompt)
    || /square is drawn inside a circle/i.test(prompt)
    || /coin of radius [\d.]+ rolls/i.test(prompt)
    || /two circles of radii/i.test(prompt)
    || /corners sliced off/i.test(prompt)
    || /midpoints of six of its edges/i.test(prompt)
    || /array of points/i.test(prompt)
    || /angles of a triangle form an arithmetic progression/i.test(prompt)
    || /triangle ABE is folded/i.test(prompt)
    || /triangle ABF is equilateral/i.test(prompt)
    || /diagonal of whole-number length/i.test(prompt)
    || /center of the circle that is tangent to side BC/i.test(prompt);
}
function wrapStored(inner) {
  const vb = String(inner).match(/viewBox="([\d.\- ]+)"/);
  if (!vb) return inner;
  const [, , w, h] = vb[1].trim().split(/\s+/).map(Number);
  if (!w || !h) return inner;
  // Give the stored caption its own strip below the figure so it
  // cannot sit on top of the drawing, then centre with margins.
  let src = String(inner);
  let vh = h;
  const texts = [...src.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)];
  if (texts.length) {
    const last = texts[texts.length - 1];
    const ly = numAttr(last[1], 'y');
    if (ly > h - 26 && !/transform=/.test(last[1])) {
      vh = h + 20;
      src = src.slice(0, last.index)
        + last[0].replace(/y="[^"]*"/, 'y="' + fmt(ly + 16) + '"')
        + src.slice(last.index + last[0].length);
      src = src.replace(/viewBox="[\d.\- ]+"/, 'viewBox="0 0 ' + fmt(w) + ' ' + fmt(vh) + '"');
    }
  }
  const scale = Math.min(304 / w, 232 / vh);
  const iw = w * scale, ih = vh * scale;
  const x = (360 - iw) / 2, y = (264 - ih) / 2;
  const cleaned = src
    .replace(/\swidth="[^"]*"/, '')
    .replace(/\sstyle="[^"]*"/, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 264" width="100%" style="max-width:360px;display:block;margin:0 auto" role="img">`
    + `<rect x="1" y="1" width="358" height="262" rx="14" fill="#f8fbff" stroke="#bfd4f2"/>`
    + cleaned.replace('<svg', `<svg x="${fmt(x)}" y="${fmt(y)}" width="${fmt(iw)}" height="${fmt(ih)}" overflow="visible"`)
    + '</svg>';
}
function solutionDiagram(p) {
  if (!p) return '';
  const spec = exactSpec(p);
  if (spec && overridesStored(p)) return renderGeometryDiagram(spec);
  if (p.workingDiagram) return annotateDiagramLatex(wrapStored(p.workingDiagram));
  if (!isGeometry(p)) return '';
  return spec ? renderGeometryDiagram(spec) : '';
}
function inferSpec(p) { return exactSpec(p || {}); }
module.exports = { renderGeometryDiagram, inferSpec, exactSpec, isGeometry, solutionDiagram, labelToLatex, annotateDiagramLatex, labelAudit, declutterLabels };
