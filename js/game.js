// game.js — X01-spellogica (301/501/701), bust, double out, uitgooisuggesties en statistieken
(function (root) {
  'use strict';
  const G = root.Geom || (typeof require !== 'undefined' ? require('./geom.js') : null);

  class X01 {
    constructor(opts) {
      opts = opts || {};
      this.start = opts.start || 501;
      this.doubleOut = opts.doubleOut !== false;
      this.players = (opts.names || ['Speler 1']).map((n) => ({ name: n, legs: 0 }));
      this.history = [];   // alle afgesloten beurten (alle legs)
      this.legTurns = [];  // afgesloten beurten in deze leg
      this.leg = 0; this.starter = 0; this.winner = null;
      this.cur = { p: 0, darts: [] };
    }

    static from(obj) { const g = new X01(); return Object.assign(g, obj); }

    remaining(p) {
      return this.start - this.legTurns.filter((t) => t.p === p).reduce((s, t) => s + t.points, 0);
    }

    evalTurn(rem, darts) {
      let r = rem, used = 0;
      for (const d of darts) {
        used++; r -= d.value;
        if (r === 0) {
          if (!this.doubleOut || d.mult === 2) return { points: rem, bust: false, finished: true, after: 0, used };
          return { points: 0, bust: true, finished: false, after: rem, used };
        }
        if (r < 0 || (this.doubleOut && r === 1)) return { points: 0, bust: true, finished: false, after: rem, used };
      }
      return { points: rem - r, bust: false, finished: false, after: r, used };
    }

    current() {
      const rem = this.remaining(this.cur.p);
      return Object.assign({ rem }, this.evalTurn(rem, this.cur.darts));
    }

    addDart(d) {
      if (this.winner !== null) return { ok: false, reason: 'Leg is al uit' };
      const c = this.current();
      if (c.bust) return { ok: false, reason: 'Bust — haal je darts weg' };
      if (this.cur.darts.length >= 3) return { ok: false, reason: '3 pijlen gegooid — haal je darts weg' };
      this.cur.darts.push(d);
      return this._after();
    }

    replaceDart(i, d) {
      if (this.winner !== null || i < 0 || i >= this.cur.darts.length) return { ok: false };
      this.cur.darts[i] = d;
      return this._after();
    }

    _after() {
      const c = this.current();
      if (c.finished) {
        this.cur.darts = this.cur.darts.slice(0, c.used);
        const t = this._commit();
        this.winner = t.p; this.players[t.p].legs++;
        return { ok: true, finished: true, turn: t };
      }
      return { ok: true, bust: c.bust, turnDone: c.bust || this.cur.darts.length === 3 };
    }

    _commit() {
      const c = this.current();
      const t = {
        p: this.cur.p, darts: this.cur.darts.slice(), points: c.bust ? 0 : c.points, bust: c.bust,
        leg: this.leg, thrown: c.finished ? c.used : 3,
      };
      this.legTurns.push(t); this.history.push(t);
      return t;
    }

    next() {
      if (this.winner !== null) return null;
      const t = this._commit();
      this.cur = { p: (t.p + 1) % this.players.length, darts: [] };
      return t;
    }

    undo() {
      if (this.winner !== null) {
        const t = this.legTurns.pop(); this.history.pop();
        this.players[t.p].legs--; this.winner = null;
        this.cur = { p: t.p, darts: t.darts.slice(0, -1) };
        return;
      }
      if (this.cur.darts.length) { this.cur.darts.pop(); return; }
      if (this.legTurns.length) {
        const t = this.legTurns.pop(); this.history.pop();
        this.cur = { p: t.p, darts: t.darts.slice() };
      }
    }

    newLeg() {
      this.leg++; this.starter = (this.starter + 1) % this.players.length;
      this.legTurns = []; this.winner = null;
      this.cur = { p: this.starter, darts: [] };
    }

    stats(p) {
      const ts = this.history.filter((t) => t.p === p);
      const points = ts.reduce((s, t) => s + t.points, 0);
      const darts = ts.reduce((s, t) => s + t.thrown, 0);
      return {
        avg: darts ? (points / darts) * 3 : 0,
        darts, high: ts.reduce((m, t) => Math.max(m, t.points), 0),
        t180: ts.filter((t) => t.points === 180).length,
        t100: ts.filter((t) => t.points >= 100).length,
      };
    }
  }

  // ---------- uitgooi-suggesties ----------
  const ALL = [];
  for (let s = 20; s >= 1; s--) ALL.push(G.dart(s, 3));
  ALL.push(G.dart(25, 2), G.dart(25, 1));
  for (let s = 20; s >= 1; s--) ALL.push(G.dart(s, 1));
  for (let s = 20; s >= 1; s--) ALL.push(G.dart(s, 2));
  const setupRank = new Map(ALL.map((d, i) => [d.label, i]));
  const FAV = [20, 16, 8, 18, 12, 10, 4, 2, 14, 6, 25, 1];
  const finRank = (d) => { const i = FAV.indexOf(d.seg); return i >= 0 ? i : 20 + (20 - d.seg); };
  const cache = new Map();

  function checkout(rem, dartsLeft, doubleOut) {
    if (doubleOut === undefined) doubleOut = true;
    if (rem <= 1 && doubleOut) return null;
    if (rem > 180 || dartsLeft <= 0) return null;
    const key = rem + '|' + dartsLeft + '|' + doubleOut;
    if (cache.has(key)) return cache.get(key);
    const finishers = doubleOut ? ALL.filter((d) => d.mult === 2) : ALL;
    const byVal = new Map();
    finishers.forEach((d) => { const cur = byVal.get(d.value); if (!cur || finRank(d) < finRank(cur)) byVal.set(d.value, d); });
    let best = null;
    const consider = (setup) => {
      const need = rem - setup.reduce((s, d) => s + d.value, 0);
      const f = byVal.get(need);
      if (!f) return;
      const score = setup.length * 1000 + finRank(f) * 10 + setup.reduce((s, d) => s + setupRank.get(d.label), 0) * 0.1;
      if (!best || score < best.score) best = { score, darts: setup.concat([f]) };
    };
    for (let n = 1; n <= dartsLeft && !best; n++) {
      if (n === 1) consider([]);
      else if (n === 2) ALL.forEach((a) => consider([a]));
      else ALL.forEach((a) => ALL.forEach((b) => { if (setupRank.get(a.label) <= setupRank.get(b.label)) consider([a, b]); }));
    }
    const res = best ? best.darts.map((d) => d.label) : null;
    cache.set(key, res);
    return res;
  }

  const api = { X01, checkout };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Game = api;
})(typeof window !== 'undefined' ? window : globalThis);
