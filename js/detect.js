// detect.js — herkent nieuwe darts door het huidige beeld te vergelijken met het beeld van vóór de worp.
// Werkt op grijswaardenbeelden (Uint8Array, breedte w, hoogte h).
(function (root) {
  'use strict';

  const DEFAULTS = {
    diffThresh: 30,      // hoeveel een pixel moet veranderen om als "anders" te tellen (0-255)
    motionPx: 4,         // zoveel (steekproef)pixels die tussen 2 frames veranderen = beweging
    stableFrames: 5,     // aantal rustige frames voordat we gaan vergelijken (~0,4 s)
    minComp: 6,          // kleinere vlekjes worden genegeerd
    minDartPx: 25,       // minder veranderde pixels dan dit = geen dart
    maxDartFrac: 0.08,   // meer dan dit deel van het bordgebied veranderd = hand/lichaam in beeld
    tipDir: 'auto',      // 'auto' | 'up' | 'down' | 'left' | 'right'
    span: 120,           // max. afstand (px) tussen stukjes van dezelfde dart (≈ 0,6 × bordstraal in beeld)
  };

  class DartDetector {
    constructor(w, h, opts) {
      this.w = w; this.h = h;
      this.opts = Object.assign({}, DEFAULTS, opts || {});
      this.mask = null; this.maskIdx = null; this.sampleIdx = null;
      this.baseline = null; this.empty = null; this.prev = null;
      this.stable = 0; this.obstructed = false;
      this.dartsIn = 0; this.load = 0; this.extFull = false;
      this.lastMotion = 0; this.lastBin = null; this.lastDart = null;
    }

    setMask(mask) {
      this.mask = mask;
      let n = 0;
      for (let i = 0; i < mask.length; i++) if (mask[i]) n++;
      this.maskIdx = new Int32Array(n);
      const s = [];
      let k = 0;
      for (let i = 0; i < mask.length; i++) if (mask[i]) { this.maskIdx[k++] = i; if (k % 3 === 0) s.push(i); }
      this.sampleIdx = Int32Array.from(s);
      this.roiCount = n;
      this.baseline = null; this.empty = null; this.prev = null; this.stable = 0; this.obstructed = false;
    }

    // Nieuw referentiebeeld vastleggen (leeg bord)
    reset(gray) {
      this.baseline = gray.slice();
      this.empty = gray.slice();
      this.obstructed = false;
      this.stable = 0;
      this.dartsIn = 0; this.load = 0;
    }

    // Verschilbeeld met compensatie voor helderheidsverschuiving (auto-belichting van de camera)
    diffMap(a, b) {
      const idx = this.maskIdx;
      let sum = 0;
      for (let k = 0; k < idx.length; k++) sum += a[idx[k]] - b[idx[k]];
      const offset = sum / Math.max(1, idx.length);
      const bin = new Uint8Array(this.w * this.h);
      const thr = this.opts.diffThresh, weak = thr * 0.55;
      let n = 0;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        const d = Math.abs(a[i] - b[i] - offset);
        if (d > thr) { bin[i] = 2; n++; } else if (d > weak) bin[i] = 1;
      }
      return { bin, n, offset };
    }

    process(gray) {
      if (!this.mask) return null;
      if (!this.baseline) { this.reset(gray); this.prev = gray; return { type: 'ready' }; }

      // 1. Is het beeld rustig?
      let m = 0;
      const s = this.sampleIdx, prev = this.prev, thr = this.opts.diffThresh;
      for (let k = 0; k < s.length; k++) if (Math.abs(gray[s[k]] - prev[s[k]]) > thr) m++;
      this.prev = gray;
      this.lastMotion = m;
      if (m >= this.opts.motionPx) { this.stable = 0; return null; }
      this.stable++;
      if (this.stable !== this.opts.stableFrames) return null;

      // 2. Net rustig geworden: vergelijken met het beeld van vóór de worp
      const d = this.diffMap(gray, this.baseline);
      this.lastBin = d.bin;
      const large = this.opts.maxDartFrac * this.roiCount;

      if (d.n < this.opts.minDartPx) {
        if (this.obstructed) { this.obstructed = false; return { type: 'clear' }; }
        return null;
      }

      // Zitten er darts in het bord en lijkt het beeld nu weer op het lege bord? Dan zijn ze eruit gehaald.
      // (Werkt ook als je ze één voor één met alleen je hand eruit trekt.)
      if (this.dartsIn > 0) {
        const e = this.diffMap(gray, this.empty);
        if (e.n < Math.max(this.opts.minDartPx * 2, this.load * 0.3)) {
          this.lastBin = e.bin;
          return this._takeout(gray);
        }
      }

      if (d.n > large) { this.obstructed = true; return { type: 'obstructed', n: d.n }; }

      if (this.obstructed) {
        // Er stond iemand voor het bord en het beeld is anders, maar het bord is nog niet leeg
        this.obstructed = false;
        this.baseline = gray.slice();
        return { type: 'changed', n: d.n };
      }

      // Beurt is vol (3 pijlen / bust / uit): elke verandering is nu weghalen, geen nieuwe dart
      if (this.extFull || this.dartsIn >= 3) {
        this.baseline = gray.slice();
        return { type: 'removing', n: d.n };
      }

      // Is een dart juist verdwenen? Dan lijkt dat stuk weer op het lege bord.
      if (this.isRemoval(gray, d.bin)) {
        this.baseline = gray.slice();
        this.dartsIn = Math.max(0, this.dartsIn - 1);
        return { type: 'removing', n: d.n };
      }
      const dart = this.findDart(d.bin);
      this.baseline = gray.slice();
      if (!dart) return { type: 'noise', n: d.n };
      this.dartsIn++;
      this.load = this.diffMap(gray, this.empty).n;
      this.lastDart = dart;
      return Object.assign({ type: 'dart', n: d.n }, dart);
    }

    _takeout(gray) {
      this.baseline = gray.slice(); this.empty = gray.slice();
      this.dartsIn = 0; this.load = 0; this.obstructed = false;
      return { type: 'takeout' };
    }

    // Handmatig: darts zijn weggehaald, huidig beeld = leeg bord
    forceTakeout(gray) { return this._takeout(gray); }

    isRemoval(gray, bin) {
      const e = this.empty, idx = this.maskIdx, thr = this.opts.diffThresh;
      let sum = 0; for (let k = 0; k < idx.length; k++) sum += gray[idx[k]] - e[idx[k]];
      const off = sum / Math.max(1, idx.length);
      let ch = 0, back = 0;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        if (bin[i] !== 2) continue;
        ch++;
        if (Math.abs(gray[i] - e[i] - off) < thr * 0.6) back++;
      }
      return ch > 0 && back / ch > 0.7;
    }

    // Verbonden vlekken zoeken (sterk veranderde pixels als zaad, zwak veranderde verbinden).
    // Tussen twee rustige momenten is er maar één dart bijgekomen, dus alle vlekken
    // in de buurt van de grootste horen bij dezelfde dart.
    findDart(bin) {
      const w = this.w, h = this.h;
      const label = new Int32Array(w * h);
      const stack = new Int32Array(w * h);
      const comps = [];
      let cur = 0;
      const idx = this.maskIdx;
      for (let k = 0; k < idx.length; k++) {
        const start = idx[k];
        if (bin[start] !== 2 || label[start]) continue;
        cur++;
        const px = [];
        let strong = 0, sp = 0;
        stack[sp++] = start; label[start] = cur;
        while (sp > 0) {
          const i = stack[--sp];
          px.push(i); if (bin[i] === 2) strong++;
          const x = i % w, y = (i - x) / w;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              const j = yy * w + xx;
              if (bin[j] && !label[j]) { label[j] = cur; stack[sp++] = j; }
            }
          }
        }
        if (strong >= this.opts.minComp) comps.push(px);
      }
      if (!comps.length) return null;
      comps.sort((a, b) => b.length - a.length);
      const main = pcaOf(comps[0], w);
      let pts = comps[0].slice();
      const span = this.opts.span;
      for (let c = 1; c < comps.length; c++) {
        const q = comps[c];
        // kleinste afstand van een pixel van dit stukje tot het zwaartepunt van de grootste vlek
        let best = Infinity;
        for (let k = 0; k < q.length; k += 2) {
          const x = q[k] % w, y = (q[k] - x) / w;
          const dd = Math.hypot(x - main.cx, y - main.cy);
          if (dd < best) best = dd;
        }
        if (best < span) pts = pts.concat(q);
      }
      return this.tipOf(pts);
    }

    // Tip bepalen: de dunne kant van de vlek (de flight is breder dan de punt)
    tipOf(pts) {
      const w = this.w;
      const p = pcaOf(pts, w);
      if (p.len < 4) return { tip: [p.cx, p.cy], other: [p.cx, p.cy], len: p.len, count: pts.length, conf: 0.3 };
      const zone = p.len * 0.25;
      const ends = Math.max(1.5, p.len * 0.03);
      let cntA = 0, cntB = 0;
      let ax = 0, ay = 0, an = 0, bx = 0, by = 0, bn = 0;
      for (let k = 0; k < pts.length; k++) {
        const i = pts[k];
        const x = i % w, y = (i - x) / w;
        const t = (x - p.cx) * p.ux + (y - p.cy) * p.uy;
        if (t < p.tmin + zone) cntA++;
        if (t > p.tmax - zone) cntB++;
        if (t <= p.tmin + ends) { ax += x; ay += y; an++; }
        if (t >= p.tmax - ends) { bx += x; by += y; bn++; }
      }
      const A = [ax / an, ay / an], B = [bx / bn, by / bn];
      let tipIsA = cntA <= cntB; // minder pixels = dunner = punt
      const dir = this.opts.tipDir;
      if (dir === 'up') tipIsA = A[1] < B[1];
      else if (dir === 'down') tipIsA = A[1] > B[1];
      else if (dir === 'left') tipIsA = A[0] < B[0];
      else if (dir === 'right') tipIsA = A[0] > B[0];
      const ratio = Math.min(cntA, cntB) / Math.max(1, Math.max(cntA, cntB));
      return {
        tip: tipIsA ? A : B,
        other: tipIsA ? B : A,
        len: p.len,
        count: pts.length,
        conf: dir === 'auto' ? +(1 - ratio).toFixed(2) : 1,
      };
    }
  }

  function pcaOf(pts, w) {
    let sx = 0, sy = 0;
    const n = pts.length;
    for (let k = 0; k < n; k++) { const i = pts[k]; const x = i % w; sx += x; sy += (i - x) / w; }
    const cx = sx / n, cy = sy / n;
    let xx = 0, yy = 0, xy = 0;
    for (let k = 0; k < n; k++) {
      const i = pts[k]; const x = i % w, y = (i - x) / w;
      const dx = x - cx, dy = y - cy;
      xx += dx * dx; yy += dy * dy; xy += dx * dy;
    }
    const theta = 0.5 * Math.atan2(2 * xy, xx - yy);
    const ux = Math.cos(theta), uy = Math.sin(theta);
    let tmin = Infinity, tmax = -Infinity;
    for (let k = 0; k < n; k++) {
      const i = pts[k]; const x = i % w, y = (i - x) / w;
      const t = (x - cx) * ux + (y - cy) * uy;
      if (t < tmin) tmin = t; if (t > tmax) tmax = t;
    }
    return { cx, cy, ux, uy, tmin, tmax, len: tmax - tmin };
  }

  const api = { DartDetector, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Detect = api;
})(typeof window !== 'undefined' ? window : globalThis);
