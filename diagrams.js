'use strict';
/* Read-only viewer for the Diagram Maker diagrams in diagrams/*.js.
   The drawing code (text wrapping, shapes, elbow links) is ported from diagrammaker/app.js,
   so a diagram looks the same here as in the editor. Nothing can be edited.

   Markup it reads:
     <button class="dgm-preview" data-project="wsea" data-view="simple">  inline preview, opens the viewer
     <button data-open="wsea" data-view="full">                           opens the viewer on that diagram
   Projects are listed in PROJECTS below. Diagram files load on demand from diagrams/<project>-<view>.js.
   A project with only some views lists them in `views`; the viewer hides the other tabs. */
(() => {
  const PROJECTS = {
    wsea: { title: 'Automatic Wholesome Stories & Narration for Short Form Content (WSEA)' },
    rvea: { title: 'Automatic Rank Videos Editor for Short Form Content (RVEA)' },
    pse: { title: 'Automatic Trading Signals & Stock Dashboard for the PSE', views: ['full'] },
  };
  const VIEWS = { simple: 'Simplified', full: 'In-depth' };

  /* ============================================================ drawing (from Diagram Maker) */
  const NS = 'http://www.w3.org/2000/svg';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rd = v => Math.round(v * 100) / 100;
  const hyp = Math.hypot;
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fpt = p => `${rd(p.x)} ${rd(p.y)}`;
  const unit = (dx, dy) => { const L = hyp(dx, dy) || 1; return { x: dx / L, y: dy / L }; };
  const FONTS = {
    sans: 'Segoe UI, system-ui, -apple-system, Roboto, Helvetica, Arial, sans-serif',
    serif: 'Georgia, Cambria, Times New Roman, serif',
    mono: 'Consolas, Cascadia Mono, Menlo, Courier New, monospace',
    hand: 'Segoe Print, Bradley Hand, Comic Sans MS, cursive',
  };
  const SHAPES = ['rect', 'ellipse', 'diamond', 'para', 'hex', 'cyl'];
  const LH = 1.25, SUBGAP = 4, TOP_PAD = 14;
  const isShape = e => SHAPES.includes(e.type);
  const mctx = document.createElement('canvas').getContext('2d');
  const fontStr = e => `${e.i ? 'italic ' : ''}${e.b ? 'bold ' : ''}${e.fs}px ${FONTS[e.ff] || FONTS.sans}`;
  let MAP = new Map();   // id -> element of the diagram being drawn

  /* ============================================================ dark palette
     Diagram Maker draws light diagrams. Here every colour keeps its hue but its lightness is
     flipped so it reads on the site's dark theme: lines and text turn light, boxes turn dark.
     Boxes are slightly see-through and group panels mostly see-through, so the translucent
     viewer (and the page behind it) still shows. */
  const BG = '#0d1117';
  const memo = new Map();
  function hsl(hex) {
    let h = hex.replace('#', '');
    if (h.length === 3) h = h.replace(/./g, c => c + c);
    const n = parseInt(h, 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(hue * 60 + 360) % 360, s, l];
  }
  // kind: 'ink' (lines, outlines, text), 'fill' (a box), 'frame' (a group panel behind boxes)
  function dark(c, kind) {
    if (!c || c === 'none' || c === 'transparent' || !/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(c)) return c || 'none';
    const key = c + kind;
    if (memo.has(key)) return memo.get(key);
    const [h, s, l] = hsl(c);
    let out;
    if (kind === 'ink') out = `hsl(${rd(h)} ${rd(Math.min(s, 0.85) * 100)}% ${rd(clamp(1 - l, 0.6, 0.92) * 100)}%)`;
    else {
      const L = clamp(0.07 + (1 - l) * 0.55, 0.07, 0.3), a = kind === 'frame' ? 0.32 : 0.86;
      out = `hsl(${rd(h)} ${rd(s * 55)}% ${rd(L * 100)}% / ${a})`;
    }
    memo.set(key, out);
    return out;
  }

  function wrapText(text, maxW) {
    const out = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const t = line === '' ? word : line + ' ' + word;
        if (mctx.measureText(t).width <= maxW) { line = t; continue; }
        if (line !== '') { out.push(line); line = ''; }
        if (mctx.measureText(word).width <= maxW) { line = word; continue; }
        let chunk = '';
        for (const ch of word) {
          if (chunk && mctx.measureText(chunk + ch).width > maxW) { out.push(chunk); chunk = ch; } else chunk += ch;
        }
        line = chunk;
      }
      out.push(line);
    }
    return out;
  }

  const skew = e => Math.min(e.w * 0.2, 34);
  const cylRy = e => clamp(e.h * 0.14, 6, 22);
  function innerW(e) {
    if (e.va === 'top' && e.type === 'rect') return Math.max(24, e.w - 48);
    switch (e.type) {
      case 'ellipse': return Math.max(24, e.w * 0.72);
      case 'diamond': return Math.max(24, e.w * 0.54);
      case 'para': case 'hex': return Math.max(24, e.w - 2 * skew(e) - 6);
      default: return Math.max(24, e.w - 16);
    }
  }
  const innerCY = e => (e.type === 'cyl' ? (e.h + cylRy(e)) / 2 : e.h / 2);
  function shapeLines(e) {
    if (!e._lines) { mctx.font = fontStr(e); e._lines = wrapText(e.text, innerW(e)); }
    return e._lines;
  }
  const subFs = e => Math.max(9, Math.round(e.fs * 0.8));
  const subStyle = e => ({ fs: subFs(e), ff: e.ff, tc: e.sc || '#64748b', b: false, i: false });
  function subLines(e) {
    if (!e._slines) { mctx.font = fontStr(subStyle(e)); e._slines = wrapText(e.sub, innerW(e)); }
    return e._slines;
  }
  function textMetrics(e) {
    const n1 = e.text ? shapeLines(e).length : 0, n2 = e.sub ? subLines(e).length : 0;
    const h1 = n1 * e.fs * LH, h2 = n2 * subFs(e) * LH;
    return { n1, n2, h1, h2, total: h1 + (n1 && n2 ? SUBGAP : 0) + h2 };
  }
  const textTop = (e, total) => (e.va === 'top' ? (e.type === 'cyl' ? 2 * cylRy(e) : 0) + TOP_PAD : innerCY(e) - total / 2);

  function endInfo(end) {
    const s = end.id && MAP.get(end.id);
    return s ? { s, c: { x: s.x + s.w / 2, y: s.y + s.h / 2 } } : { s: null, c: { x: end.x, y: end.y } };
  }
  function polyPts(s) {
    const w = s.w, h = s.h;
    switch (s.type) {
      case 'diamond': return [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]];
      case 'para': { const k = skew(s); return [[k, 0], [w, 0], [w - k, h], [0, h]]; }
      case 'hex': { const k = skew(s); return [[k, 0], [w - k, 0], [w, h / 2], [w - k, h], [k, h], [0, h / 2]]; }
    }
    return null;
  }
  function rayPoly(P, cx, cy, dx, dy) {
    let best = Infinity;
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length];
      const ex = b[0] - a[0], ey = b[1] - a[1], den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((a[0] - cx) * ey - (a[1] - cy) * ex) / den;
      const u = ((a[0] - cx) * dy - (a[1] - cy) * dx) / den;
      if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9 && t < best) best = t;
    }
    return best === Infinity ? 1 : best;
  }
  function boundary(s, t) {
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2, dx = t.x - cx, dy = t.y - cy;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return { x: cx, y: s.y };
    const hw = s.w / 2, hh = s.h / 2;
    let k;
    if (s.type === 'ellipse') k = 1 / Math.sqrt((dx * dx) / (hw * hw) + (dy * dy) / (hh * hh));
    else { const P = polyPts(s); k = P ? rayPoly(P, hw, hh, dx, dy) : 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh); }
    return { x: cx + dx * k, y: cy + dy * k };
  }
  const sideAnchor = (s, horiz, positive) => horiz
    ? { x: positive ? s.x + s.w : s.x, y: s.y + s.h / 2 }
    : { x: s.x + s.w / 2, y: positive ? s.y + s.h : s.y };

  function dedupe(P) {
    const out = [];
    for (const p of P) { const q = out[out.length - 1]; if (!q || hyp(p.x - q.x, p.y - q.y) > 0.01) out.push(p); }
    return out.length < 2 ? [P[0], P[P.length - 1]] : out;
  }
  function roundedPath(P, R = 9) {
    let d = 'M' + fpt(P[0]);
    for (let i = 1; i < P.length - 1; i++) {
      const a = P[i - 1], b = P[i], c = P[i + 1];
      const l1 = hyp(b.x - a.x, b.y - a.y), l2 = hyp(c.x - b.x, c.y - b.y), r = Math.min(R, l1 / 2, l2 / 2);
      if (r < 0.5 || !l1 || !l2) { d += 'L' + fpt(b); continue; }
      d += `L${fpt({ x: b.x - ((b.x - a.x) / l1) * r, y: b.y - ((b.y - a.y) / l1) * r })}Q${fpt(b)} ${fpt({ x: b.x + ((c.x - b.x) / l2) * r, y: b.y + ((c.y - b.y) / l2) * r })}`;
    }
    return d + 'L' + fpt(P[P.length - 1]);
  }
  function polyMid(P) {
    let total = 0;
    for (let i = 1; i < P.length; i++) total += hyp(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y);
    let acc = 0;
    for (let i = 1; i < P.length; i++) {
      const L = hyp(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y);
      if (acc + L >= total / 2 && L > 0) { const t = (total / 2 - acc) / L; return { x: P[i - 1].x + (P[i].x - P[i - 1].x) * t, y: P[i - 1].y + (P[i].y - P[i - 1].y) * t }; }
      acc += L;
    }
    return P[0];
  }
  const head = (tip, u, L, hw) => {
    const bx = tip.x - u.x * L, by = tip.y - u.y * L;
    return [tip, { x: bx - u.y * hw, y: by + u.x * hw }, { x: bx + u.y * hw, y: by - u.x * hw }];
  };
  function routedPts(sa, A, sb, B, r) {
    let ax = r.o !== 'v';
    const c0 = r.c[0], p0 = sa ? sideAnchor(sa, ax, ax ? c0 >= A.x : c0 >= A.y) : A;
    const pts = [p0];
    let cur = p0;
    for (const v of r.c) { cur = ax ? { x: v, y: cur.y } : { x: cur.x, y: v }; pts.push(cur); ax = !ax; }
    if (!ax) { const p1 = sb ? sideAnchor(sb, true, cur.x > B.x) : B; pts.push({ x: cur.x, y: p1.y }, p1); }
    else { const p1 = sb ? sideAnchor(sb, false, cur.y > B.y) : B; pts.push({ x: p1.x, y: cur.y }, p1); }
    return dedupe(pts);
  }

  function geom(l) {
    const ia = endInfo(l.from), ib = endInfo(l.to), A = ia.c, B = ib.c;
    const off = l.off || { x: 0, y: 0 };
    let p0, p1, c = null, P = null;
    if (l.style === 'elbow' && l.route && Array.isArray(l.route.c) && l.route.c.length) {
      P = routedPts(ia.s, A, ib.s, B, l.route); p0 = P[0]; p1 = P[P.length - 1];
    } else if (l.style === 'elbow') {
      const dx = B.x - A.x, dy = B.y - A.y, horiz = Math.abs(dx) >= Math.abs(dy);
      p0 = ia.s ? sideAnchor(ia.s, horiz, horiz ? dx >= 0 : dy >= 0) : A;
      p1 = ib.s ? sideAnchor(ib.s, horiz, horiz ? dx < 0 : dy < 0) : B;
      if (ia.s && ib.s && !off.x && !off.y) {
        if (horiz && Math.abs(p0.y - p1.y) < 12) { const y = (p0.y + p1.y) / 2; p0 = { x: p0.x, y }; p1 = { x: p1.x, y }; }
        else if (!horiz && Math.abs(p0.x - p1.x) < 12) { const x = (p0.x + p1.x) / 2; p0 = { x, y: p0.y }; p1 = { x, y: p1.y }; }
      }
      if (horiz) { const m = (p0.x + p1.x) / 2 + off.x; P = [p0, { x: m, y: p0.y }, { x: m, y: p1.y }, p1]; }
      else { const m = (p0.y + p1.y) / 2 + off.y; P = [p0, { x: p0.x, y: m }, { x: p1.x, y: m }, p1]; }
      P = dedupe(P);
    } else if (l.style === 'curve') {
      c = { x: (A.x + B.x) / 2 + 2 * off.x, y: (A.y + B.y) / 2 + 2 * off.y };
      p0 = ia.s ? boundary(ia.s, c) : A;
      p1 = ib.s ? boundary(ib.s, c) : B;
    } else {
      p0 = ia.s ? boundary(ia.s, B) : A;
      p1 = ib.s ? boundary(ib.s, A) : B;
    }
    let n0, n1;
    if (P) { n0 = P[1]; n1 = P[P.length - 2]; } else if (c) { n0 = n1 = c; } else { n0 = p1; n1 = p0; }
    const d0 = unit(p0.x - n0.x, p0.y - n0.y), d1 = unit(p1.x - n1.x, p1.y - n1.y);
    const AL = 8 + 3 * l.sw, AW = AL * 0.42;
    let q0 = p0, q1 = p1, h0 = null, h1 = null;
    if (l.head0) { h0 = head(p0, d0, AL, AW); const k = Math.min(AL * 0.75, hyp(n0.x - p0.x, n0.y - p0.y) * 0.9); q0 = { x: p0.x - d0.x * k, y: p0.y - d0.y * k }; }
    if (l.head1) { h1 = head(p1, d1, AL, AW); const k = Math.min(AL * 0.75, hyp(n1.x - p1.x, n1.y - p1.y) * 0.9); q1 = { x: p1.x - d1.x * k, y: p1.y - d1.y * k }; }
    let d, poly, mid;
    if (P) { const Q = P.slice(); Q[0] = q0; Q[Q.length - 1] = q1; d = roundedPath(Q); poly = P; mid = polyMid(P); }
    else if (c) {
      d = `M${fpt(q0)}Q${fpt(c)} ${fpt(q1)}`;
      poly = []; for (let i = 0; i <= 16; i++) { const t = i / 16, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), cc = t * t; poly.push({ x: a * p0.x + b * c.x + cc * p1.x, y: a * p0.y + b * c.y + cc * p1.y }); }
      mid = { x: 0.25 * p0.x + 0.5 * c.x + 0.25 * p1.x, y: 0.25 * p0.y + 0.5 * c.y + 0.25 * p1.y };
    } else {
      d = `M${fpt(q0)}L${fpt(q1)}`; poly = [p0, p1]; mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    }
    return { d, poly, mid, h0, h1 };
  }

  function elBounds(e) {
    if (e.type === 'line') {
      const g = geom(e);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const add = p => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); };
      g.poly.forEach(add); if (g.h0) g.h0.forEach(add); if (g.h1) g.h1.forEach(add);
      if (e.text) {
        const lines = e.text.split('\n'); mctx.font = fontStr(e);
        let mw = 0; for (const t of lines) mw = Math.max(mw, mctx.measureText(t).width);
        add({ x: g.mid.x - mw / 2, y: g.mid.y - (lines.length * e.fs * LH) / 2 }); add({ x: g.mid.x + mw / 2, y: g.mid.y + (lines.length * e.fs * LH) / 2 });
      }
      const m = e.sw / 2 + 2;
      return { x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m };
    }
    const m = e.type === 'text' ? 0 : e.sw / 2;
    return { x: e.x - m, y: e.y - m, w: e.w + 2 * m, h: e.h + 2 * m };
  }

  const dashArr = e => (e.dash === 'dashed' ? ` stroke-dasharray="${rd(e.sw * 4)} ${rd(e.sw * 3)}"` : e.dash === 'dotted' ? ` stroke-dasharray="0.01 ${rd(e.sw * 2.6)}"` : '');
  function textBlock(e, lines, x, cy, anchor, extra = '') {
    const lh = e.fs * LH, n = lines.length;
    let s = `<text font-family="${esc(FONTS[e.ff] || FONTS.sans)}" font-size="${e.fs}" fill="${dark(e.tc, 'ink')}" text-anchor="${anchor}"${e.b ? ' font-weight="bold"' : ''}${e.i ? ' font-style="italic"' : ''} xml:space="preserve" style="white-space:pre"${extra}>`;
    for (let k = 0; k < n; k++) s += `<tspan x="${rd(x)}" y="${rd(cy + (k - (n - 1) / 2) * lh + e.fs * 0.34)}">${esc(lines[k]) || ' '}</tspan>`;
    return s + '</text>';
  }
  function textSvg(e) {
    if (!e.text) return '';
    const x = e.ta === 'center' ? e.w / 2 : e.ta === 'right' ? e.w - 4 : 4;
    return textBlock(e, e.text.split('\n'), x, e.h / 2, e.ta === 'center' ? 'middle' : e.ta === 'right' ? 'end' : 'start');
  }
  function badgeSvg(e) {
    const w = e.w, h = e.h;
    let x = w - 2, y = 2;
    if (e.va === 'top') { x = w - 18; y = 18; }
    else if (e.type === 'ellipse') { x = w * 0.854; y = h * 0.146; }
    else if (e.type === 'diamond') { x = w * 0.75; y = h * 0.25; }
    else if (e.type === 'hex') { x = w - skew(e); y = 0; }
    const col = e.va === 'top' ? e.tc : !e.stroke || /^(none|#fff(fff)?)$/i.test(e.stroke) ? '#64748b' : e.stroke;
    const ink = dark(col, 'ink');
    return `<g transform="translate(${rd(x)} ${rd(y)})"><circle r="8.5" fill="${BG}" stroke="${ink}" stroke-width="1.3"/><text y="3.8" text-anchor="middle" font-family="Georgia, serif" font-style="italic" font-weight="bold" font-size="11.5" fill="${ink}">i</text></g>`;
  }
  function shapeSvg(e, badges) {
    if (e.type === 'text') return textSvg(e);
    const w = rd(e.w), h = rd(e.h), fill = dark(e.fill || 'none', e.va === 'top' ? 'frame' : 'fill');
    const st = `stroke="${dark(e.stroke, 'ink')}" stroke-width="${e.sw}" stroke-linejoin="round" stroke-linecap="${e.dash === 'dotted' ? 'round' : 'butt'}"${dashArr(e)}`;
    let s;
    switch (e.type) {
      case 'ellipse': s = `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${fill}" ${st}/>`; break;
      case 'rect': s = `<rect width="${w}" height="${h}" rx="${rd(Math.min(e.r || 0, w / 2, h / 2))}" fill="${fill}" ${st}/>`; break;
      case 'cyl': {
        const ry = rd(cylRy(e)), rx = w / 2;
        s = `<path d="M0 ${ry}A${rx} ${ry} 0 0 1 ${w} ${ry}V${rd(h - ry)}A${rx} ${ry} 0 0 1 0 ${rd(h - ry)}Z" fill="${fill}" ${st}/>` +
            `<path d="M0 ${ry}A${rx} ${ry} 0 0 0 ${w} ${ry}" fill="none" ${st}/>`;
        break;
      }
      default: s = `<polygon points="${polyPts(e).map(p => rd(p[0]) + ',' + rd(p[1])).join(' ')}" fill="${fill}" ${st}/>`;
    }
    if (e.text || e.sub) {
      const iw = innerW(e), cx = e.w / 2;
      const x = e.ta === 'left' ? cx - iw / 2 : e.ta === 'right' ? cx + iw / 2 : cx;
      const anchor = e.ta === 'left' ? 'start' : e.ta === 'right' ? 'end' : 'middle';
      const m = textMetrics(e), top = textTop(e, m.total);
      if (m.n1) s += textBlock(e, shapeLines(e), x, top + m.h1 / 2, anchor);
      if (m.n2) s += textBlock(subStyle(e), subLines(e), x, top + m.h1 + (m.n1 ? SUBGAP : 0) + m.h2 / 2, anchor);
    }
    if (badges && e.note) s += badgeSvg(e);
    return s;
  }
  function lineSvg(e) {
    const g = geom(e);
    const ink = dark(e.stroke, 'ink');
    let s = `<path d="${g.d}" fill="none" stroke="${ink}" stroke-width="${e.sw}" stroke-linejoin="round" stroke-linecap="${e.dash === 'dashed' ? 'butt' : 'round'}"${dashArr(e)}/>`;
    for (const h of [g.h0, g.h1]) if (h) s += `<polygon points="${h.map(p => rd(p.x) + ',' + rd(p.y)).join(' ')}" fill="${ink}" stroke="${ink}" stroke-width="1" stroke-linejoin="round"/>`;
    if (e.text) s += textBlock(e, e.text.split('\n'), g.mid.x, g.mid.y, 'middle', ` paint-order="stroke" stroke="${BG}" stroke-width="6" stroke-linejoin="round"`);
    return s;
  }

  // Draws one diagram: SVG markup of its parts (shapes with a note get data-n) and its bounds.
  // keep(e) can leave parts out (the inline previews skip the title, summary and legend).
  function draw(d, badges, keep = () => true) {
    MAP = new Map(d.els.map(e => [e.id, e]));
    let body = '', x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    d.els.forEach((e, n) => {
      if (!keep(e)) return;
      const b = elBounds(e);
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
      const tag = isShape(e) && e.note ? ` class="dv-hit" data-n="${n}"` : '';
      body += e.type === 'line' ? `<g>${lineSvg(e)}</g>` : `<g${tag} transform="translate(${rd(e.x)} ${rd(e.y)})">${shapeSvg(e, badges)}</g>`;
    });
    return { body, b: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
  }

  /* ============================================================ loading */
  const loading = {};
  function load(id) {
    window.DIAGRAMS = window.DIAGRAMS || {};
    if (window.DIAGRAMS[id]) return Promise.resolve(window.DIAGRAMS[id]);
    return loading[id] || (loading[id] = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = `diagrams/${id}.js`;
      s.onload = () => (window.DIAGRAMS[id] ? res(window.DIAGRAMS[id]) : rej(new Error(id)));
      s.onerror = () => { delete loading[id]; rej(new Error(id)); };
      document.head.appendChild(s);
    }));
  }

  /* ============================================================ inline previews */
  function preview(btn) {
    load(`${btn.dataset.project}-${btn.dataset.view}`).then(d => {
      const { body, b } = draw(d, false, e => e.role !== 'header' && e.role !== 'legend'), p = 16;
      const w = Math.ceil(b.w + 2 * p), h = Math.ceil(b.h + 2 * p), tall = h > w * 0.9, k = tall ? 0.75 : 1;
      btn.querySelector('.dgm-canvas').innerHTML =
        `<svg xmlns="${NS}" width="${Math.round(w * k)}" height="${Math.round(h * k)}" viewBox="${Math.floor(b.x - p)} ${Math.floor(b.y - p)} ${w} ${h}" role="img" aria-label="${esc(d.title)}">${body}</svg>`;
      btn.classList.toggle('tall', tall);
    }).catch(() => { btn.querySelector('.dgm-canvas').textContent = 'The diagram could not be loaded.'; });
  }

  /* ============================================================ full-screen viewer */
  const dlg = document.createElement('dialog');
  dlg.className = 'dv';
  dlg.innerHTML = `
    <div class="dv-bar">
      <b class="dv-title"></b>
      <div class="dv-tabs" role="tablist">${Object.entries(VIEWS).map(([v, label]) => `<button type="button" role="tab" data-view="${v}">${label}</button>`).join('')}</div>
      <div class="dv-zoom">
        <button type="button" data-zoom="out" aria-label="Zoom out">&minus;</button>
        <span class="dv-pct" aria-live="polite">100%</span>
        <button type="button" data-zoom="in" aria-label="Zoom in">+</button>
        <button type="button" data-zoom="fit">Fit</button>
      </div>
      <button type="button" class="dv-close" aria-label="Close the diagram">&times;</button>
    </div>
    <div class="dv-stage"><svg xmlns="${NS}"><g class="dv-world"></g></svg><p class="dv-msg" hidden></p></div>
    <aside class="dv-note" hidden aria-live="polite">
      <button type="button" class="dv-note-x" aria-label="Close the note">&times;</button>
      <h4></h4><p class="dv-sub"></p><code></code><div class="dv-text"></div>
    </aside>
    <p class="dv-hint">Drag to move &middot; scroll or pinch to zoom &middot; click a box marked <i>i</i> to read about it</p>`;
  document.body.appendChild(dlg);
  const $ = s => dlg.querySelector(s);
  const stage = $('.dv-stage'), world = $('.dv-world'), note = $('.dv-note'), msg = $('.dv-msg');
  const V = { project: null, view: null, d: null, b: null, x: 0, y: 0, z: 1 };

  const apply = () => {
    world.setAttribute('transform', `translate(${rd(V.x)} ${rd(V.y)}) scale(${V.z})`);
    $('.dv-pct').textContent = Math.round(V.z * 100) + '%';
  };
  // Fit shows the whole diagram. On opening, a diagram that would be too small to read that way
  // (a tall one, or any big one on a phone) starts fitted to its width or height instead, or at
  // least at 35%, from its top-left corner; Fit still shows all of it.
  function fit(first) {
    if (!V.b) return;
    const W = stage.clientWidth, H = stage.clientHeight, p = W < 600 ? 16 : 32;
    const wide = (W - 2 * p) / V.b.w, high = (H - 2 * p) / V.b.h, all = Math.min(wide, high);
    V.z = clamp(first && all < 0.35 ? Math.min(1, Math.max(wide, high, 0.35)) : all, 0.05, 1.5);
    const w = V.b.w * V.z, h = V.b.h * V.z;
    V.x = (w <= W - 2 * p ? (W - w) / 2 : p) - V.b.x * V.z;
    V.y = (h <= H - 2 * p ? (H - h) / 2 : p) - V.b.y * V.z;
    apply();
  }
  function zoomAt(f, cx, cy) {
    const z = clamp(V.z * f, 0.05, 4);
    V.x = cx - ((cx - V.x) * z) / V.z; V.y = cy - ((cy - V.y) * z) / V.z; V.z = z;
    apply();
  }

  async function show(project, view) {
    V.project = project; V.view = view; V.d = null; V.b = null;
    $('.dv-title').textContent = PROJECTS[project] ? PROJECTS[project].title : project;
    const views = (PROJECTS[project] && PROJECTS[project].views) || Object.keys(VIEWS);
    $('.dv-tabs').hidden = views.length < 2;
    dlg.querySelectorAll('.dv-tabs button').forEach(t => {
      t.hidden = !views.includes(t.dataset.view);
      t.setAttribute('aria-selected', String(t.dataset.view === view));
    });
    note.hidden = true; world.innerHTML = ''; msg.hidden = false; msg.textContent = 'Loading the diagram…';
    try {
      const d = await load(`${project}-${view}`);
      if (V.project !== project || V.view !== view) return;   // switched again while loading
      const r = draw(d, true);
      V.d = d; V.b = r.b; world.innerHTML = r.body; msg.hidden = true;
      fit(true);
    } catch (_) { msg.textContent = 'The diagram could not be loaded.'; }
  }
  function open(project, view) {
    if (!dlg.open) { dlg.showModal(); document.documentElement.classList.add('dv-lock'); }
    show(project, view);
  }
  dlg.addEventListener('close', () => document.documentElement.classList.remove('dv-lock'));

  const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
  function showNote(e) {
    note.querySelector('h4').textContent = e.text || '';
    note.querySelector('.dv-sub').textContent = e.sub || '';
    note.querySelector('code').textContent = e.path || '';
    note.querySelector('code').hidden = !e.path;
    note.querySelector('.dv-text').innerHTML = inline(e.note);
    note.hidden = false;
  }

  // drag to pan, two fingers to pinch, wheel to zoom; a tap without movement opens a note
  const ptrs = new Map();
  let moved = false, pinch = null;
  const local = ev => { const r = stage.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
  stage.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    stage.setPointerCapture(ev.pointerId);
    ptrs.set(ev.pointerId, local(ev));
    if (ptrs.size === 1) moved = false;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: hyp(a.x - b.x, a.y - b.y) || 1 }; moved = true; }
    stage.classList.add('grab');
  });
  stage.addEventListener('pointermove', ev => {
    const prev = ptrs.get(ev.pointerId);
    if (!prev) return;
    const p = local(ev);
    if (ptrs.size === 1) {
      if (!moved && hyp(p.x - prev.x, p.y - prev.y) < 4) return;   // still a tap
      V.x += p.x - prev.x; V.y += p.y - prev.y; moved = true; apply();
      ptrs.set(ev.pointerId, p);
    } else if (ptrs.size === 2 && pinch) {
      ptrs.set(ev.pointerId, p);
      const [a, b] = [...ptrs.values()], d = hyp(a.x - b.x, a.y - b.y) || 1;
      zoomAt(d / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
      pinch.d = d;
    }
  });
  const up = ev => {
    if (!ptrs.has(ev.pointerId)) return;
    ptrs.delete(ev.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (!ptrs.size) {
      stage.classList.remove('grab');
      if (!moved && ev.type === 'pointerup' && V.d) {
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        const g = hit && hit.closest && hit.closest('.dv-hit');
        if (g) showNote(V.d.els[+g.dataset.n]); else note.hidden = true;
      }
    }
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', ev => {
    ev.preventDefault();
    const p = local(ev), dy = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
    zoomAt(Math.exp(-dy * (ev.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
  }, { passive: false });
  stage.addEventListener('dblclick', ev => { const p = local(ev); zoomAt(1.8, p.x, p.y); });

  const center = () => ({ x: stage.clientWidth / 2, y: stage.clientHeight / 2 });
  dlg.addEventListener('click', ev => {
    if (ev.target === dlg) { dlg.close(); return; }   // a click in the gap around the panel (the backdrop) closes it
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.dataset.view) show(V.project, t.dataset.view);
    else if (t.dataset.zoom === 'fit') fit(false);
    else if (t.dataset.zoom) { const c = center(); zoomAt(t.dataset.zoom === 'in' ? 1.4 : 1 / 1.4, c.x, c.y); }
    else if (t.classList.contains('dv-close')) dlg.close();
    else if (t.classList.contains('dv-note-x')) note.hidden = true;
  });
  dlg.addEventListener('keydown', ev => {
    const c = center();
    if (ev.key === '+' || ev.key === '=') zoomAt(1.4, c.x, c.y);
    else if (ev.key === '-' || ev.key === '_') zoomAt(1 / 1.4, c.x, c.y);
    else if (ev.key === '0') fit(false);
    else return;
    ev.preventDefault();
  });
  window.addEventListener('resize', () => { if (dlg.open && V.b) fit(true); });

  /* ============================================================ wiring */
  document.querySelectorAll('.dgm-preview').forEach(preview);
  document.addEventListener('click', ev => {
    const t = ev.target.closest('[data-open], .dgm-preview');
    if (!t || dlg.contains(t)) return;
    open(t.dataset.open || t.dataset.project, t.dataset.view || 'full');
  });
})();
