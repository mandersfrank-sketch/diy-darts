// boardsvg.js — dartbord tekenen als SVG (scorebord, correctie en heatmap)
(function (root) {
  'use strict';
  const G = root.Geom, NS = 'http://www.w3.org/2000/svg';
  const P = (r, a) => { const t = (a * Math.PI) / 180; return [r * Math.cos(t), -r * Math.sin(t)]; };
  function el(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; }

  function draw(svg, opts) {
    opts = opts || {};
    svg.innerHTML = '';
    const R = G.R, base = el('g', { opacity: opts.dim ? 0.5 : 1 }, svg);
    el('circle', { cx: 0, cy: 0, r: 202, fill: '#111' }, base);
    const ring = (r1, r2, a1, a2, fill, seg, m) => {
      const p1 = P(r2, a1), p2 = P(r2, a2), p3 = P(r1, a2), p4 = P(r1, a1);
      el('path', { d: `M${p1} A${r2} ${r2} 0 0 1 ${p2} L${p3} A${r1} ${r1} 0 0 0 ${p4} Z`, fill, stroke: '#9aa', 'stroke-width': 0.6, class: 'seg', 'data-seg': seg, 'data-m': m }, base);
    };
    for (let i = 0; i < 20; i++) {
      const c = G.segmentCenterDeg(i), a1 = c + 9, a2 = c - 9, even = i % 2 === 0, seg = G.SEGMENTS[i];
      const single = even ? '#1b1b1b' : '#efe3c4', color = even ? '#d64541' : '#1f9d55';
      ring(R.bullOut, R.tripleIn, a1, a2, single, seg, 1);
      ring(R.tripleIn, R.tripleOut, a1, a2, color, seg, 3);
      ring(R.tripleOut, R.doubleIn, a1, a2, single, seg, 1);
      ring(R.doubleIn, R.doubleOut, a1, a2, color, seg, 2);
      const t = P(186, c);
      el('text', { x: t[0], y: t[1], fill: '#fff', 'font-size': 17, 'font-weight': 700, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, svg).textContent = seg;
    }
    el('circle', { cx: 0, cy: 0, r: R.bullOut, fill: '#1f9d55', stroke: '#9aa', 'stroke-width': 0.6, class: 'seg', 'data-seg': 25, 'data-m': 1 }, base);
    el('circle', { cx: 0, cy: 0, r: R.bullIn, fill: '#d64541', stroke: '#9aa', 'stroke-width': 0.6, class: 'seg', 'data-seg': 25, 'data-m': 2 }, base);
    const hi = el('g', { 'pointer-events': 'none' }, svg);
    const mk = el('g', { 'pointer-events': 'none' }, svg);
    return { svg, base, hi, mk };
  }

  function highlight(b, specs) {
    b.hi.innerHTML = '';
    if (!specs || !specs.length) return;
    b.base.querySelectorAll('.seg').forEach((p) => {
      const seg = +p.dataset.seg, m = +p.dataset.m;
      if (specs.some((sp) => (sp.seg === undefined || sp.seg === seg) && (sp.m === undefined || sp.m === m))) {
        const c = p.cloneNode(); c.setAttribute('fill', 'rgba(242,193,78,0.45)'); c.setAttribute('stroke', '#f2c14e'); c.setAttribute('stroke-width', 1.5); c.removeAttribute('class');
        b.hi.appendChild(c);
      }
    });
  }

  function markers(b, darts, numbered) {
    b.mk.innerHTML = '';
    darts.forEach((d, i) => {
      if (d.x === undefined || d.x === null) return;
      el('circle', { cx: d.x, cy: -d.y, r: 7, fill: d.bot ? '#8f98ff' : '#f2c14e', stroke: '#000', 'stroke-width': 2 }, b.mk);
      if (numbered !== false) el('text', { x: d.x, y: -d.y, 'font-size': 10, 'font-weight': 800, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#000' }, b.mk).textContent = i + 1;
    });
  }

  // Heatmap: elke pijl een vage gloed, samen zie je waar je pijlen landen
  function heatmap(b, pts) {
    b.mk.innerHTML = '';
    const svg = b.svg;
    if (!svg.querySelector('#heatBlur')) {
      const defs = el('defs', {}, svg);
      const f = el('filter', { id: 'heatBlur', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
      el('feGaussianBlur', { stdDeviation: 5 }, f);
    }
    const g = el('g', { filter: 'url(#heatBlur)' }, b.mk);
    const op = Math.max(0.08, Math.min(0.5, 12 / Math.sqrt(pts.length + 1)));
    pts.forEach((p) => el('circle', { cx: p[0], cy: -p[1], r: 6, fill: `rgba(255,70,20,${op})` }, g));
    const dots = el('g', {}, b.mk);
    if (pts.length <= 400) pts.forEach((p) => el('circle', { cx: p[0], cy: -p[1], r: 1.6, fill: '#ffe27a' }, dots));
  }

  root.BoardSVG = { draw, highlight, markers, heatmap };
})(window);
