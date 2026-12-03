// detect.js — herkent nieuwe darts door het huidige beeld te vergelijken met het beeld van vóór de worp.
// Werkt op grijswaardenbeelden (Uint8Array, breedte w, hoogte h).
(function (root) {
  'use strict';

  const DEFAULTS = {
    diffThresh: 35,      // hoeveel een pixel moet veranderen om als "anders" te tellen (0-255)
    motionPx: 4,         // zoveel (steekproef)pixels die tussen 2 frames veranderen = beweging
    stableFrames: 5,     // aantal rustige frames voordat we gaan vergelijken (~0,4 s)
    minComp: 6,          // kleinere vlekjes worden genegeerd
    minDartPx: 25,       // minder veranderde pixels dan dit = geen dart
    minElong: 1.6,       // een dart is langwerpig: lengte/breedte minstens dit (ruis is rond)
    maxDartFrac: 0.08,   // meer dan dit deel van het bordgebied veranderd = hand/lichaam in beeld
    restoreFrac: 0.55,   // zoveel van de plek van een dart moet weer "leeg bord" zijn = dart weggehaald
    tipDir: 'auto',      // 'auto' | 'up' | 'down' | 'left' | 'right'
    span: 120,           // max. afstand (px) tussen stukjes van dezelfde dart (≈ 0,6 × bordstraal in beeld)
  };

  class DartDetector {
    constructor(w, h, opts) {
      this.w = w; this.h = h;
      this.opts = Object.assign({}, DEFAULTS, opts || {});
      this.mask = null; this.maskIdx = null; this.sampleIdx = null;
      this.baseline = null; this.empty = null; this.prev = null; this.frames = [];
      this.stable = 0; this.obstructed = false;
      this.regions = []; this.extFull = false;
      this.lastMotion = 0; this.lastBin = null; this.lastDart = null;
    }
    get dartsIn() { return this.regions.length; }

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
      this.baseline = null; this.empty = null; this.prev = null; this.frames = []; this.stable = 0; this.obstructed = false; this.regions = [];
    }

    // Nieuw referentiebeeld vastleggen (leeg bord)
    reset(gray) {
      this.baseline = gray.slice();
      this.empty = gray.slice();
      this.obstructed = false;
      this.stable = 0;
      this.regions = [];
    }

    offset(a, b) {
      const idx = this.maskIdx;
      let sum = 0;
      for (let k = 0; k < idx.length; k += 2) sum += a[idx[k]] - b[idx[k]];
      return sum / Math.max(1, Math.ceil(idx.length / 2));
    }

    // Verschilbeeld t.o.v. referentie b. Een pixel telt alleen als hij in ALLE recente frames
    // veranderd is (flikkering/ruis in één frame telt niet), met correctie voor auto-belichting.
    diffMap(frames, b) {
      if (!Array.isArray(frames)) frames = [frames];
      const offs = frames.map((f) => this.offset(f, b));
      const idx = this.maskIdx;
      const bin = new Uint8Array(this.w * this.h);
      const thr = this.opts.diffThresh, weak = thr * 0.55;
      let n = 0;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        let d = 1e9;
        for (let f = 0; f < frames.length; f++) { const v = Math.abs(frames[f][i] - b[i] - offs[f]); if (v < d) d = v; }
        if (d > thr) { bin[i] = 2; n++; } else if (d > weak) bin[i] = 1;
      }
      return { bin, n };
    }

    avgFrames() {
      const fs = this.frames, n = fs.length, out = new Uint8Array(fs[0].length);
      for (let i = 0; i < out.length; i++) { let s = 0; for (let f = 0; f < n; f++) s += fs[f][i]; out[i] = (s / n + 0.5) | 0; }
      return out;
    }

    // Hoeveel van de plek van een dart lijkt weer op het lege bord? (1 pixel speling voor trillen)
    restoredFrac(cur, region, off) {
      const e = this.empty, w = this.w, thr = this.opts.diffThresh * 0.7;
      let back = 0;
      for (let k = 0; k < region.length; k++) {
        const i = region[k];
        let best = 1e9;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const v = Math.abs(cur[i] - e[i + dy * w + dx] - off); if (v < best) best = v;
        }
        if (best < thr) back++;
      }
      return region.length ? back / region.length : 1;
    }

    process(gray) {
      if (!this.mask) return null;
      if (!this.baseline) { this.reset(gray); this.prev = gray; this.frames = [gray]; return { type: 'ready' }; }

      // 1. Is het beeld rustig?
      let m = 0;
      const s = this.sampleIdx, prev = this.prev, thr = this.opts.diffThresh;
      for (let k = 0; k < s.length; k++) if (Math.abs(gray[s[k]] - prev[s[k]]) > thr) m++;
      this.prev = gray;
      this.frames.push(gray); if (this.frames.length > 3) this.frames.shift();
      this.lastMotion = m;
      if (m >= this.opts.motionPx) { this.stable = 0; return null; }
      this.stable++;
      const first = this.stable === this.opts.stableFrames;
      const periodic = this.stable > this.opts.stableFrames && this.stable % 40 === 0; // elke ~3 s rust
      if (!first && !periodic) return null;
      return this.evaluate(periodic);
    }

    evaluate(periodic) {
      const cur = this.avgFrames();
      const d = this.diffMap(this.frames, this.baseline);
      this.lastBin = d.bin;

      // A. Zitten er darts in het bord? Kijk per dart of zijn plek weer leeg is.
      let restored = [];
      if (this.regions.length) {
        const off = this.offset(cur, this.empty);
        restored = this.regions.map((r) => this.restoredFrac(cur, r, off) >= this.opts.restoreFrac);
        if (restored.every(Boolean)) return this._takeout(cur);
      }

      // B. Niks (wezenlijks) veranderd
      if (d.n < this.opts.minDartPx) {
        if (periodic) { this.baseline = cur; if (!this.regions.length) this.empty = cur; } // langzame lichtverandering opvangen
        if (this.obstructed) { this.obstructed = false; return { type: 'clear' }; }
        return null;
      }
      if (periodic) return null; // nieuwe darts alleen direct na beweging

      // C. Iemand (groot) voor het bord
      if (d.n > this.opts.maxDartFrac * this.roiCount) { this.obstructed = true; return { type: 'obstructed', n: d.n }; }

      // D. Sommige darts eruit gehaald (één voor één)
      if (restored.some(Boolean)) {
        this.regions = this.regions.filter((r, i) => !restored[i]);
        this.baseline = cur; this.obstructed = false;
        return { type: 'removing', n: d.n, left: this.regions.length };
      }
      if (this.obstructed) { this.obstructed = false; this.baseline = cur; return { type: 'changed', n: d.n }; }

      // E. Beurt is vol (3 pijlen / bust / uit): verandering = weghalen, geen nieuwe dart
      if (this.extFull || this.regions.length >= 3) { this.baseline = cur; return { type: 'removing', n: d.n, left: this.regions.length }; }

      // F. Nieuwe dart?
      const dart = this.findDart(d.bin);
      this.baseline = cur;
      if (!dart) return { type: 'noise', n: d.n };
      this.regions.push(dart.region);
      this.lastDart = dart;
      return Object.assign({ type: 'dart', n: d.n }, dart);
    }

    _takeout(cur) {
      this.baseline = cur.slice(); this.empty = cur.slice();
      this.regions = []; this.obstructed = false;
      return { type: 'takeout' };
    }

    // Handmatig: darts zijn weggehaald, huidig beeld = leeg bord
    forceTakeout(gray) { return this._takeout(this.frames.length ? this.avgFrames() : gray); }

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
            if (yy < 1 || yy >= h - 1) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              if (xx < 1 || xx >= w - 1) continue;
              const j = yy * w + xx;
              if (bin[j] && !label[j]) { label[j] = cur; stack[sp++] = j; }
            }
          }
        }
        if (strong >= this.opts.minComp) { px.strong = strong; comps.push(px); }
      }
      if (!comps.length) return null;
      comps.sort((a, b) => b.strong - a.strong);
      // De grootste vlek moet zelf al een behoorlijk stuk dart zijn (geen losse ruispuntjes)
      if (comps[0].strong < this.opts.minDartPx * 0.5) return null;
      const main = pcaOf(comps[0], w);
      let pts = comps[0].slice(), strongTot = comps[0].strong;
      const span = this.opts.span;
      for (let c = 1; c < comps.length; c++) {
        const q = comps[c];
        let best = Infinity;
        for (let k = 0; k < q.length; k += 2) {
          const x = q[k] % w, y = (q[k] - x) / w;
          const dd = Math.hypot(x - main.cx, y - main.cy);
          if (dd < best) best = dd;
        }
        if (best < span) { pts = pts.concat(q); strongTot += q.strong; }
      }
      if (strongTot < this.opts.minDartPx) return null;
      const all = pcaOf(pts, w);
      if (all.elong < this.opts.minElong) return null; // rond vlekje = ruis/licht, geen dart
      const dart = this.tipOf(pts);
      // plek van deze dart onthouden (voor herkennen van weghalen)
      const strongPts = pts.filter((i) => bin[i] === 2);
      const step = Math.max(1, Math.floor(strongPts.length / 800));
      dart.region = Int32Array.from(strongPts.filter((_, k) => k % step === 0));
      dart.elong = +all.elong.toFixed(2);
      return dart;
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
    const a = (xx + yy) / 2, b = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
    const l1 = a + b, l2 = Math.max(a - b, 1e-6 + n / 12); // n/12: minimale breedte van 1 pixel
    return { cx, cy, ux, uy, tmin, tmax, len: tmax - tmin, elong: Math.sqrt(l1 / l2) };
  }

  const api = { DartDetector, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Detect = api;
})(typeof window !== 'undefined' ? window : globalThis);
