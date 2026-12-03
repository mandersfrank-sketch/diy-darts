// geom.js — bordmaten, homografie (bordvlak <-> camerabeeld) en scoreberekening
// Bordcoördinaten in millimeters, middelpunt = (0,0), x naar rechts, y omhoog.
(function (root) {
  'use strict';

  // Volgorde van de segmenten, met de klok mee vanaf boven
  const SEGMENTS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

  // Officiële maten (straal in mm, gemeten tot de binnenkant van de draad)
  const R = {
    bullIn: 6.35,
    bullOut: 15.9,
    tripleIn: 99,
    tripleOut: 107,
    doubleIn: 162,
    doubleOut: 170,
  };

  // Kalibratiepunten: buitenrand van de dubbelring, midden in het segment
  const CALIB_BOARD = [
    [0, 170],   // midden van de 20 (boven)
    [170, 0],   // midden van de 6 (rechts)
    [0, -170],  // midden van de 3 (onder)
    [-170, 0],  // midden van de 11 (links)
  ];
  const CALIB_LABELS = ['20 (boven)', '6 (rechts)', '3 (onder)', '11 (links)'];

  // Kalibratiesets: 4 punten, 9 punten (8 op de rand + bull), 17 punten (8 rand + 8 triple + bull)
  function ringPoint(seg, r) { const i = SEGMENTS.indexOf(seg), t = ((90 - i * 18) * Math.PI) / 180; return [r * Math.cos(t), r * Math.sin(t)]; }
  const EIGHT = [20, 4, 6, 2, 3, 16, 11, 12];
  function calibSet(n) {
    const out = [];
    if (n === 4) [20, 6, 3, 11].forEach((sg) => out.push({ b: ringPoint(sg, 170), label: `buitenkant dubbelring, midden van de ${sg}` }));
    else {
      EIGHT.forEach((sg) => out.push({ b: ringPoint(sg, 170), label: `buitenkant dubbelring, midden van de ${sg}` }));
      if (n === 17) EIGHT.forEach((sg) => out.push({ b: ringPoint(sg, 107), label: `buitenkant triple ring, midden van de ${sg}` }));
      out.push({ b: [0, 0], label: 'precies het midden van de bull' });
    }
    return out;
  }

  // Homografie met de kleinste-kwadratenmethode (≥ 4 punten), genormaliseerd voor stabiliteit
  function normT(pts) {
    const n = pts.length; let cx = 0, cy = 0;
    pts.forEach((p) => { cx += p[0]; cy += p[1]; }); cx /= n; cy /= n;
    let d = 0; pts.forEach((p) => { d += Math.hypot(p[0] - cx, p[1] - cy); }); d = d / n || 1;
    const s = Math.SQRT2 / d;
    return [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1];
  }
  function mul(A, B) {
    const C = new Array(9).fill(0);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) C[r * 3 + c] += A[r * 3 + k] * B[k * 3 + c];
    return C;
  }
  function homographyLS(src, dst) {
    if (src.length === 4) return homography(src, dst);
    const Ts = normT(src), Td = normT(dst);
    const S = src.map((p) => apply(Ts, p[0], p[1])), D = dst.map((p) => apply(Td, p[0], p[1]));
    const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0)), Atb = new Array(8).fill(0);
    const addRow = (row, b) => { for (let i = 0; i < 8; i++) { Atb[i] += row[i] * b; for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j]; } };
    for (let i = 0; i < S.length; i++) {
      const [x, y] = S[i], [u, v] = D[i];
      addRow([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
      addRow([0, 0, 0, x, y, 1, -v * x, -v * y], v);
    }
    const h = solve(AtA, Atb);
    const Hn = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
    const H = mul(invert(Td), mul(Hn, Ts));
    return H.map((v) => v / H[8]);
  }

  // Lineair stelsel oplossen (Gauss met pivotering)
  function solve(A, b) {
    const n = b.length;
    const M = A.map((row, i) => row.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-12) throw new Error('Kalibratiepunten liggen (bijna) op één lijn');
      [M[c], M[piv]] = [M[piv], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((row, i) => row[n] / row[i]);
  }

  // Homografie H zodat dst ~ H * src (4 puntparen)
  function homography(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = solve(A, b);
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  function apply(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }

  function invert(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-15) throw new Error('Homografie niet inverteerbaar');
    const inv = [
      A, -(b * i - c * h), b * f - c * e,
      B, a * i - c * g, -(a * f - c * d),
      C, -(a * h - b * g), a * e - b * d,
    ];
    return inv.map((v) => v / det);
  }

  // Score voor een punt op het bord (mm)
  function score(x, y) {
    const r = Math.hypot(x, y);
    if (r > R.doubleOut) return { seg: 0, mult: 0, value: 0, label: 'MIS', r };
    if (r <= R.bullIn) return { seg: 25, mult: 2, value: 50, label: 'BULL', r };
    if (r <= R.bullOut) return { seg: 25, mult: 1, value: 25, label: '25', r };
    const deg = (Math.atan2(y, x) * 180) / Math.PI;
    const a = (90 - deg + 360) % 360; // 0 = boven, met de klok mee
    const idx = Math.floor((a + 9) / 18) % 20;
    const seg = SEGMENTS[idx];
    let mult = 1;
    if (r >= R.tripleIn && r <= R.tripleOut) mult = 3;
    else if (r >= R.doubleIn) mult = 2;
    return { seg, mult, value: seg * mult, label: makeLabel(seg, mult), r };
  }

  function makeLabel(seg, mult) {
    if (mult === 0 || seg === 0) return 'MIS';
    if (seg === 25) return mult === 2 ? 'BULL' : '25';
    return (mult === 3 ? 'T' : mult === 2 ? 'D' : '') + seg;
  }

  function dart(seg, mult) {
    if (!seg || !mult) return { seg: 0, mult: 0, value: 0, label: 'MIS' };
    return { seg, mult, value: seg * mult, label: makeLabel(seg, mult) };
  }

  // Middelpunt-hoek (wiskundige graden) van segment-index i
  function segmentCenterDeg(i) { return 90 - i * 18; }

  // Representatieve bordpositie voor een handmatig ingevoerde dart (voor het tekenen)
  function positionFor(seg, mult) {
    if (!seg) return null;
    if (seg === 25) return mult === 2 ? [0, 0] : [0, 11];
    const i = SEGMENTS.indexOf(seg);
    const r = mult === 3 ? 103 : mult === 2 ? 166 : 135;
    const t = (segmentCenterDeg(i) * Math.PI) / 180;
    return [r * Math.cos(t), r * Math.sin(t)];
  }

  const api = { SEGMENTS, R, CALIB_BOARD, CALIB_LABELS, calibSet, homographyLS, homography, apply, invert, score, dart, makeLabel, segmentCenterDeg, positionFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Geom = api;
})(typeof window !== 'undefined' ? window : globalThis);
