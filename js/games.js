// games.js — alle spellen, teams, legs/sets, uitgooisuggesties en de bot.
// Elke actie (dart / volgende / nieuwe leg) wordt opgeslagen. Ongedaan maken en pijlen verbeteren
// = de actie aanpassen en het hele spel opnieuw afspelen. Daardoor kun je élke pijl uit de huidige
// en vorige beurt achteraf corrigeren, in elk spel.
(function (root) {
  'use strict';
  const G = root.Geom || require('./geom.js');

  // ---------- hulpjes ----------
  function rng(seed) {
    let a = seed >>> 0 || 1;
    return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const sum = (ds) => ds.reduce((s, d) => s + d.value, 0);
  const zeros = (n, v) => Array.from({ length: n }, () => (v === undefined ? 0 : typeof v === 'function' ? v() : v));

  function labelToDart(label) {
    if (!label || label === 'MIS') return G.dart(0, 0);
    if (label === 'BULL') return G.dart(25, 2);
    if (label === '25') return G.dart(25, 1);
    const m = /^([DT]?)(\d+)$/.exec(label);
    if (!m) return G.dart(0, 0);
    return G.dart(+m[2], m[1] === 'T' ? 3 : m[1] === 'D' ? 2 : 1);
  }

  // Kleur van een dart (voor Halve It)
  function colourOf(d) {
    if (!d.seg) return null;
    if (d.seg === 25) return d.mult === 2 ? 'rood' : 'groen';
    const even = G.SEGMENTS.indexOf(d.seg) % 2 === 0;
    if (d.mult === 1) return even ? 'zwart' : 'wit';
    return even ? 'rood' : 'groen';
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
  const coCache = new Map();
  function checkout(rem, dartsLeft, doubleOut) {
    if (doubleOut === undefined) doubleOut = true;
    if (rem <= 0 || (rem === 1 && doubleOut) || rem > 180 || dartsLeft <= 0) return null;
    const key = rem + '|' + dartsLeft + '|' + doubleOut;
    if (coCache.has(key)) return coCache.get(key);
    const finishers = doubleOut ? ALL.filter((d) => d.mult === 2) : ALL;
    const byVal = new Map();
    finishers.forEach((d) => { const c = byVal.get(d.value); if (!c || finRank(d) < finRank(c)) byVal.set(d.value, d); });
    let best = null;
    const consider = (setup) => {
      const f = byVal.get(rem - sum(setup));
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
    coCache.set(key, res);
    return res;
  }

  // ---------- gedeelde spelstructuur ----------
  // cfg.sides = [{ name, members: [{ name, bot }] }]   (bot = 0 voor mens, 1-10 voor botniveau)
  function baseState(cfg) {
    return {
      sides: cfg.sides.map((x) => ({ name: x.name, members: x.members })),
      n: cfg.sides.length, p: 0, mi: zeros(cfg.sides.length), turn: [], turnEnded: false,
      phase: 'play', winner: null,
    };
  }
  function thrower(s) { const sd = s.sides[s.p]; return sd.members[s.mi[s.p] % sd.members.length]; }
  function advance(s, skip) {
    s.mi[s.p]++;
    let k = 0;
    do { s.p = (s.p + 1) % s.n; k++; } while (skip && skip(s.p) && k <= s.n);
    s.turn = []; s.turnEnded = false;
  }
  function endIfTurnFull(s) { if (s.turn.length >= 3) s.turnEnded = true; }

  // legs & sets (set = best of 5 legs = eerste tot 3)
  function matchInit(s, cfg) {
    s.m = { mode: cfg.matchMode === 'sets' ? 'sets' : 'legs', bestOf: cfg.bestOf || 1, legs: zeros(s.n), sets: zeros(s.n), starter: 0, legNo: 0 };
  }
  const need = (m) => Math.floor(m.bestOf / 2) + 1;
  function winLeg(s, p) {
    const m = s.m; m.legs[p]++;
    let setWon = false, matchWon;
    if (m.mode === 'sets') {
      if (m.legs[p] >= 3) { m.sets[p]++; setWon = true; m.legs = zeros(s.n); }
      matchWon = m.sets[p] >= need(m);
    } else matchWon = m.legs[p] >= need(m);
    s.phase = matchWon ? 'over' : 'legover'; s.winner = p; s.turnEnded = true;
    return { ok: true, legWon: true, setWon, matchWon, winner: p };
  }
  function newLegCommon(s) {
    s.mi[s.p]++;
    s.m.legNo++; s.m.starter = (s.m.starter + 1) % s.n;
    s.p = s.m.starter; s.turn = []; s.turnEnded = false; s.phase = 'play'; s.winner = null;
  }
  function matchLine(s, i) {
    const m = s.m;
    return m.mode === 'sets' ? `Sets ${m.sets[i]} · Legs ${m.legs[i]}` : (m.bestOf > 1 ? `Legs ${m.legs[i]}` : '');
  }
  function matchTitle(s) {
    const m = s.m;
    return m.bestOf <= 1 ? '' : m.mode === 'sets' ? `Best of ${m.bestOf} sets (set = best of 5 legs)` : `Best of ${m.bestOf} legs`;
  }
  const join = (...a) => a.filter(Boolean).join(' · ');
  function legResult(s, i) { const m = s.m; return { score: m.mode === 'sets' ? m.sets[i] : m.legs[i], label: m.mode === 'sets' ? `${m.sets[i]} ${m.sets[i] === 1 ? 'set' : 'sets'}` : `${m.legs[i]} ${m.legs[i] === 1 ? 'leg' : 'legs'}` }; }

  // ---------- X01 ----------
  const X01 = {
    title: (c) => `${c.start || 501}${c.doubleOut === false ? ' (single out)' : ''}`,
    legs: true,
    init(cfg) {
      const s = baseState(cfg); matchInit(s, cfg);
      s.start = cfg.start || 501; s.dbl = cfg.doubleOut !== false;
      s.score = zeros(s.n, s.start); s.ts = s.start; s.bust = false;
      s.st = zeros(s.n, () => ({ pts: 0, darts: 0, high: 0, t100: 0, t180: 0, co: 0 }));
      return s;
    },
    dart(s, d) {
      s.turn.push(d);
      const rem = s.ts - sum(s.turn);
      if (rem === 0 && (!s.dbl || d.mult === 2)) {
        s.score[s.p] = 0;
        const st = s.st[s.p]; st.pts += s.ts; st.darts += s.turn.length; st.high = Math.max(st.high, s.ts); st.co = Math.max(st.co, s.ts);
        if (s.ts >= 100) st.t100++;
        const ev = winLeg(s, s.p); ev.say = 'Game shot! ' + s.sides[s.p].name; return ev;
      }
      if (rem <= 0 || (s.dbl && rem === 1)) { s.score[s.p] = s.ts; s.bust = true; s.turnEnded = true; return { ok: true, bust: true, say: 'No score' }; }
      s.score[s.p] = rem; endIfTurnFull(s);
      return { ok: true };
    },
    next(s) {
      const pts = s.bust ? 0 : s.ts - s.score[s.p];
      const st = s.st[s.p]; st.pts += pts; st.darts += 3; st.high = Math.max(st.high, pts);
      if (pts >= 100) st.t100++; if (pts === 180) st.t180++;
      const say = s.bust ? 'No score' : String(pts);
      advance(s); s.ts = s.score[s.p]; s.bust = false;
      return { ok: true, say };
    },
    newLeg(s) { newLegCommon(s); s.score = zeros(s.n, s.start); s.ts = s.start; s.bust = false; return { ok: true }; },
    view(s) {
      const co = !s.turnEnded && s.phase === 'play' ? checkout(s.score[s.p], 3 - s.turn.length, s.dbl) : null;
      return {
        rows: s.sides.map((sd, i) => ({ big: s.score[i], small: join(matchLine(s, i), 'gem. ' + avg(s.st[i]).toFixed(1)) })),
        total: s.bust ? 'BUST' : String(sum(s.turn)),
        hint: co ? 'Uitgooi: ' + co.join(' · ') : '',
        hi: co ? [specOf(co[0])] : [],
        stats: { head: ['Gem.', 'Hoogste', '100+', '180', 'Hoogste finish'], rows: s.st.map((st) => [avg(st).toFixed(1), st.high, st.t100, st.t180, st.co || '–']) },
        sub: matchTitle(s),
      };
    },
    aim(s) {
      const rem = s.score[s.p], left = 3 - s.turn.length;
      return x01Aim(rem, left, s.dbl);
    },
    result: legResult,
  };
  const avg = (st) => (st.darts ? (st.pts / st.darts) * 3 : 0);
  function x01Aim(rem, left, dbl) {
    const co = checkout(rem, left, dbl);
    if (co) return co[0];
    if (rem > 60) return 'T20';
    if (!dbl) return rem > 20 ? 'T20' : String(rem);
    for (const dv of [40, 32, 16, 36, 24, 20, 8, 12]) { const x = rem - dv; if (x >= 1 && x <= 20) return String(x); }
    return rem > 40 ? '20' : 'D' + Math.floor(rem / 2);
  }
  function specOf(label) { const d = labelToDart(label); return { seg: d.seg, m: d.mult }; }

  // ---------- Cricket ----------
  const CR = [20, 19, 18, 17, 16, 15, 25];
  const Cricket = {
    title: (c) => 'Cricket' + (c.cricketNoScore ? ' (no score)' : ''),
    legs: true,
    init(cfg) {
      const s = baseState(cfg); matchInit(s, cfg);
      s.noScore = !!cfg.cricketNoScore;
      s.marks = zeros(s.n, () => ({ 20: 0, 19: 0, 18: 0, 17: 0, 16: 0, 15: 0, 25: 0 }));
      s.pts = zeros(s.n); s.st = zeros(s.n, () => ({ marks: 0, darts: 0 }));
      return s;
    },
    dart(s, d) {
      s.turn.push(d);
      const p = s.p;
      if (CR.includes(d.seg)) {
        for (let h = 0; h < d.mult; h++) {
          s.st[p].marks++;
          if (s.marks[p][d.seg] < 3) s.marks[p][d.seg]++;
          else if (!s.noScore && s.marks.some((mk, j) => j !== p && mk[d.seg] < 3)) s.pts[p] += d.seg === 25 ? 25 : d.seg;
        }
      }
      const closed = CR.every((t) => s.marks[p][t] >= 3);
      if (closed && s.pts.every((v, j) => j === p || s.pts[p] >= v)) {
        s.st[p].darts += s.turn.length;
        const ev = winLeg(s, p); ev.say = 'Game shot! ' + s.sides[p].name; return ev;
      }
      endIfTurnFull(s);
      return { ok: true };
    },
    next(s) {
      const marks = s.turn.reduce((a, d) => a + (CR.includes(d.seg) ? d.mult : 0), 0);
      s.st[s.p].darts += 3; advance(s);
      return { ok: true, say: marks ? marks + ' marks' : 'No score' };
    },
    newLeg(s) { newLegCommon(s); s.marks = zeros(s.n, () => ({ 20: 0, 19: 0, 18: 0, 17: 0, 16: 0, 15: 0, 25: 0 })); s.pts = zeros(s.n); return { ok: true }; },
    view(s) {
      const sym = (m) => (m <= 0 ? '' : m === 1 ? '／' : m === 2 ? '✕' : '⊗');
      const open = CR.filter((t) => s.marks[s.p][t] < 3);
      return {
        rows: s.sides.map((sd, i) => ({ big: s.noScore ? CR.filter((t) => s.marks[i][t] >= 3).length + '/7' : s.pts[i], small: join(matchLine(s, i), 'MPR ' + (s.st[i].darts ? (s.st[i].marks / s.st[i].darts * 3).toFixed(2) : '0.00')) })),
        total: s.turn.reduce((a, d) => a + (CR.includes(d.seg) ? d.mult : 0), 0) + ' marks',
        hint: 'Nog open: ' + open.map((t) => (t === 25 ? 'Bull' : t)).join(' · '),
        hi: open.map((t) => ({ seg: t })),
        table: { head: ['', ...s.sides.map((x) => x.name)], rows: CR.map((t) => [t === 25 ? 'Bull' : String(t), ...s.sides.map((x, i) => sym(s.marks[i][t]))]) },
        sub: matchTitle(s),
      };
    },
    aim(s) {
      const p = s.p, mine = s.marks[p];
      const behind = s.pts.some((v, j) => j !== p && v > s.pts[p]);
      if (behind && !s.noScore) {
        const t = CR.find((x) => mine[x] >= 3 && s.marks.some((mk, j) => j !== p && mk[x] < 3));
        if (t) return t === 25 ? 'BULL' : 'T' + t;
      }
      const t = CR.find((x) => mine[x] < 3);
      return t === undefined ? 'T20' : t === 25 ? 'BULL' : 'T' + t;
    },
    result: legResult,
  };

  // ---------- Bob's 27 ----------
  const bobTarget = (r) => (r < 20 ? r + 1 : 25);
  const Bobs27 = {
    title: () => "Bob's 27",
    init(cfg) {
      const s = baseState(cfg);
      s.score = zeros(s.n, 27); s.rd = zeros(s.n); s.out = zeros(s.n, false); s.hits = zeros(s.n);
      return s;
    },
    dart(s, d) {
      s.turn.push(d);
      const t = bobTarget(s.rd[s.p]);
      if (d.seg === t && d.mult === 2) { s.score[s.p] += d.value; s.hits[s.p]++; }
      endIfTurnFull(s);
      return { ok: true };
    },
    next(s) {
      const p = s.p, t = bobTarget(s.rd[p]);
      const hit = s.turn.filter((d) => d.seg === t && d.mult === 2).length;
      let say;
      if (!hit) { s.score[p] -= t === 25 ? 50 : 2 * t; say = 'Min ' + (t === 25 ? 50 : 2 * t); if (s.score[p] <= 0) { s.out[p] = true; say = s.sides[p].name + ' is af'; } }
      else say = 'Plus ' + hit * (t === 25 ? 50 : 2 * t);
      s.rd[p]++;
      const done = (i) => s.out[i] || s.rd[i] > 20;
      if (s.sides.every((x, i) => done(i))) { finishByScore(s, s.score); return { ok: true, say, over: true }; }
      advance(s, done);
      return { ok: true, say };
    },
    view(s) {
      const t = bobTarget(s.rd[s.p]);
      return {
        rows: s.sides.map((sd, i) => ({ big: s.score[i], small: s.out[i] ? 'Af' : s.rd[i] > 20 ? 'Klaar' : `Ronde ${s.rd[i] + 1}/21 · ${s.rd[i] < 20 ? 'D' + bobTarget(s.rd[i]) : 'Bull'} · ${s.hits[i]} raak` })),
        total: '+' + s.turn.filter((d) => d.seg === t && d.mult === 2).reduce((a, d) => a + d.value, 0),
        hint: s.phase === 'play' ? `Gooi op ${t === 25 ? 'de Bull (50)' : 'D' + t}` : '',
        hi: [{ seg: t, m: 2 }],
      };
    },
    aim(s) { const t = bobTarget(s.rd[s.p]); return t === 25 ? 'BULL' : 'D' + t; },
    result(s, i) { return { score: s.score[i], label: s.out[i] ? `${s.score[i]} (af in ronde ${s.rd[i]})` : String(s.score[i]) }; },
  };

  function finishByScore(s, scores, tie) {
    s.phase = 'over'; s.turnEnded = true;
    let best = 0;
    scores.forEach((v, i) => { if (v > scores[best] || (v === scores[best] && tie && tie(i, best))) best = i; });
    s.winner = best;
  }

  // ---------- Halve It (DartCounter-versie, 12 rondes) ----------
  const HALVE_STD = [
    { k: 'n', n: 20 }, { k: 'd' }, { k: 'n', n: 19 }, { k: 't' }, { k: 'n', n: 18 }, { k: 'diff' },
    { k: 'n', n: 17 }, { k: 'exact' }, { k: 'n', n: 16 }, { k: 'same' }, { k: 'n', n: 15 }, { k: 'bull' },
  ];
  function halveDesc(r) {
    return { n: `${r.n}`, d: 'Elke double', t: 'Elke triple', diff: '3 verschillende kleuren', same: '3 dezelfde kleur', exact: `Precies ${r.target} met 3 pijlen`, bull: 'Bull (25/50)' }[r.k];
  }
  function halvePts(r, ds) {
    if (r.k === 'n') return sum(ds.filter((d) => d.seg === r.n));
    if (r.k === 'd') return sum(ds.filter((d) => d.mult === 2));
    if (r.k === 't') return sum(ds.filter((d) => d.mult === 3));
    if (r.k === 'bull') return sum(ds.filter((d) => d.seg === 25));
    if (r.k === 'exact') return ds.length && sum(ds) === r.target ? r.target : 0;
    if (ds.length < 3) return 0;
    const cs = ds.map(colourOf);
    if (cs.some((c) => !c)) return 0;
    if (r.k === 'diff') return new Set(cs).size === 3 ? sum(ds) : 0;
    if (r.k === 'same') return new Set(cs).size === 1 ? sum(ds) : 0;
    return 0;
  }
  const HalveIt = {
    title: (c) => 'Halve It' + (c.halveRandom ? ' (random)' : ''),
    init(cfg) {
      const s = baseState(cfg), R = rng(cfg.seed || 1);
      let rounds = HALVE_STD.map((r) => Object.assign({}, r));
      if (cfg.halveRandom) for (let i = rounds.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [rounds[i], rounds[j]] = [rounds[j], rounds[i]]; }
      rounds.forEach((r) => { if (r.k === 'exact') r.target = 41 + Math.floor(R() * 81); }); // 41 t/m 121
      s.rounds = rounds; s.score = zeros(s.n); s.rd = zeros(s.n);
      return s;
    },
    dart(s, d) { s.turn.push(d); endIfTurnFull(s); return { ok: true }; },
    next(s) {
      const p = s.p, r = s.rounds[s.rd[p]], pts = halvePts(r, s.turn);
      let say;
      if (pts > 0) { s.score[p] += pts; say = String(pts); } else { s.score[p] = Math.floor(s.score[p] / 2); say = 'Gehalveerd!'; }
      s.rd[p]++;
      const done = (i) => s.rd[i] >= s.rounds.length;
      if (s.sides.every((x, i) => done(i))) { finishByScore(s, s.score); return { ok: true, say, over: true }; }
      advance(s, done);
      return { ok: true, say };
    },
    view(s) {
      const r = s.rounds[Math.min(s.rd[s.p], s.rounds.length - 1)];
      const pts = halvePts(r, s.turn);
      const hi = r.k === 'n' ? [{ seg: r.n }] : r.k === 'd' ? [{ m: 2 }] : r.k === 't' ? [{ m: 3 }] : r.k === 'bull' ? [{ seg: 25 }] : [];
      return {
        rows: s.sides.map((sd, i) => ({ big: s.score[i], small: s.rd[i] >= s.rounds.length ? 'Klaar' : `Ronde ${s.rd[i] + 1}/12` })),
        total: pts ? '+' + pts : s.turn.length ? '0' : '',
        hint: s.phase === 'play' ? `Ronde ${s.rd[s.p] + 1}: ${halveDesc(r)}` : '',
        hi,
        table: { head: ['#', 'Doel'], rows: s.rounds.map((x, i) => [String(i + 1), (i === s.rd[s.p] ? '▶ ' : '') + halveDesc(x)]) },
      };
    },
    aim(s) {
      const r = s.rounds[s.rd[s.p]], k = s.turn.length;
      if (r.k === 'n') return 'T' + r.n;
      if (r.k === 'd') return 'D20';
      if (r.k === 't') return 'T20';
      if (r.k === 'bull') return 'BULL';
      if (r.k === 'diff') return ['20', '1', 'T20'][k];
      if (r.k === 'same') return '20';
      if (r.k === 'exact') { const rest = r.target - sum(s.turn); if (rest === 0) return 'MIS'; const co = checkout(rest, 3 - k, false); return co ? co[0] : '20'; }
      return 'T20';
    },
    result(s, i) { return { score: s.score[i], label: String(s.score[i]) }; },
  };

  // ---------- Random checkout ----------
  const RandomCheckout = {
    title: (c) => `Random checkout ${c.rcLo || 2}-${c.rcHi || 170}`,
    init(cfg) {
      const s = baseState(cfg), R = rng(cfg.seed || 1);
      const lo = Math.max(2, cfg.rcLo || 2), hi = Math.min(170, cfg.rcHi || 170);
      s.darts = cfg.rcDarts || 9; s.count = cfg.rcCount || 10; s.targets = [];
      while (s.targets.length < s.count) { const t = lo + Math.floor(R() * (hi - lo + 1)); if (checkout(t, 3, true)) s.targets.push(t); }
      s.k = zeros(s.n); s.hits = zeros(s.n); s.tot = zeros(s.n); s.hitDarts = zeros(s.n);
      s.rem = zeros(s.n, s.targets[0]); s.used = zeros(s.n); s.att = zeros(s.n, 'open');
      return s;
    },
    dart(s, d) {
      const p = s.p; s.turn.push(d); s.used[p]++; s.tot[p]++;
      const r = s.rem[p] - d.value;
      if (r === 0 && d.mult === 2) { s.rem[p] = 0; s.att[p] = 'hit'; s.hits[p]++; s.hitDarts[p] += s.used[p]; s.turnEnded = true; return { ok: true, say: 'Checkout!' }; }
      if (r <= 1) { s.att[p] = 'miss'; s.turnEnded = true; return { ok: true, bust: true, say: 'Bust' }; }
      s.rem[p] = r;
      if (s.used[p] >= s.darts) { s.att[p] = 'miss'; s.turnEnded = true; return { ok: true }; }
      endIfTurnFull(s);
      return { ok: true };
    },
    next(s) {
      const p = s.p;
      if (s.att[p] === 'open') {
        s.used[p] += 3 - s.turn.length;
        if (s.used[p] >= s.darts) s.att[p] = 'miss';
        else { s.mi[p]++; s.turn = []; s.turnEnded = false; return { ok: true, say: String(s.rem[p]) }; }
      }
      const say = s.att[p] === 'hit' ? '' : 'Gemist';
      s.k[p]++;
      if (s.k[p] < s.count) { s.rem[p] = s.targets[s.k[p]]; s.used[p] = 0; s.att[p] = 'open'; }
      const done = (i) => s.k[i] >= s.count;
      if (s.sides.every((x, i) => done(i))) { finishByScore(s, s.hits, (i, b) => s.hitDarts[i] < s.hitDarts[b]); return { ok: true, say, over: true }; }
      advance(s, done);
      return { ok: true, say: say || String(s.rem[s.p]) };
    },
    view(s) {
      const p = s.p, left = Math.min(3 - s.turn.length, s.darts - s.used[p]);
      const co = s.att[p] === 'open' && !s.turnEnded ? checkout(s.rem[p], left, true) : null;
      return {
        rows: s.sides.map((sd, i) => ({ big: s.k[i] >= s.count ? '✓' : s.rem[i], small: `${s.hits[i]}/${Math.min(s.k[i] + (s.att[i] === 'open' ? 0 : 1), s.count)} uit · poging ${Math.min(s.k[i] + 1, s.count)}/${s.count}` })),
        total: s.att[p] === 'hit' ? 'CHECKOUT' : s.att[p] === 'miss' ? 'GEMIST' : `${s.darts - s.used[p]} pijlen over`,
        hint: co ? 'Uitgooi: ' + co.join(' · ') : '',
        hi: co ? [specOf(co[0])] : [],
      };
    },
    aim(s) { const p = s.p; return x01Aim(s.rem[p], Math.min(3 - s.turn.length, s.darts - s.used[p]), true); },
    result(s, i) { return { score: s.hits[i], label: `${s.hits[i]}/${s.count} uit` }; },
  };

  // ---------- Around the Clock ----------
  const ATC = Array.from({ length: 20 }, (_, i) => i + 1).concat([25]);
  const AroundClock = {
    title: (c) => 'Around the Clock' + ({ double: ' (doubles)', treble: ' (triples)' }[c.atcMode] || ''),
    init(cfg) { const s = baseState(cfg); s.mode = cfg.atcMode || 'any'; s.idx = zeros(s.n); s.darts = zeros(s.n); return s; },
    dart(s, d) {
      const p = s.p; s.turn.push(d); s.darts[p]++;
      const t = ATC[s.idx[p]];
      const ok = d.seg === t && (s.mode === 'any' || (s.mode === 'double' && d.mult === 2) || (s.mode === 'treble' && (d.mult === 3 || t === 25)));
      if (ok) {
        s.idx[p]++;
        if (s.idx[p] >= ATC.length) { s.phase = 'over'; s.winner = p; s.turnEnded = true; return { ok: true, over: true, say: s.sides[p].name + ' is rond!' }; }
      }
      endIfTurnFull(s);
      return { ok: true };
    },
    next(s) { advance(s); return { ok: true }; },
    view(s) {
      const t = ATC[Math.min(s.idx[s.p], 20)], m = s.mode === 'double' ? 2 : s.mode === 'treble' && t !== 25 ? 3 : undefined;
      const lab = (i) => (i >= 21 ? '✓' : (s.mode === 'double' ? 'D' : s.mode === 'treble' && ATC[i] !== 25 ? 'T' : '') + (ATC[i] === 25 ? 'Bull' : ATC[i]));
      return {
        rows: s.sides.map((sd, i) => ({ big: lab(s.idx[i]), small: `${s.idx[i]}/21 · ${s.darts[i]} pijlen` })),
        total: '', hint: s.phase === 'play' ? 'Doel: ' + lab(s.idx[s.p]) : '', hi: [{ seg: t, m }],
      };
    },
    result(s, i) { return { score: s.idx[i] >= 21 ? -s.darts[i] : -999 + s.idx[i], label: s.idx[i] >= 21 ? `rond in ${s.darts[i]} pijlen` : `${s.idx[i]}/21` }; },
    aim(s) { const t = ATC[s.idx[s.p]]; if (t === 25) return s.mode === 'double' ? 'BULL' : '25'; return (s.mode === 'double' ? 'D' : s.mode === 'treble' ? 'T' : '') + t; },
  };

  // ---------- Shanghai ----------
  const Shanghai = {
    title: (c) => `Shanghai (${c.shRounds || 7} rondes)`,
    init(cfg) { const s = baseState(cfg); s.rounds = cfg.shRounds || 7; s.score = zeros(s.n); s.rd = zeros(s.n); return s; },
    dart(s, d) {
      const p = s.p, t = s.rd[p] + 1; s.turn.push(d);
      const on = s.turn.filter((x) => x.seg === t);
      if ([1, 2, 3].every((m) => on.some((x) => x.mult === m))) {
        s.score[p] += sum(on); s.phase = 'over'; s.winner = p; s.turnEnded = true;
        return { ok: true, over: true, say: 'Shanghai! ' + s.sides[p].name };
      }
      endIfTurnFull(s);
      return { ok: true };
    },
    next(s) {
      const p = s.p, t = s.rd[p] + 1, pts = sum(s.turn.filter((x) => x.seg === t));
      s.score[p] += pts; s.rd[p]++;
      const done = (i) => s.rd[i] >= s.rounds;
      if (s.sides.every((x, i) => done(i))) { finishByScore(s, s.score); return { ok: true, say: String(pts), over: true }; }
      advance(s, done);
      return { ok: true, say: String(pts) };
    },
    view(s) {
      const t = Math.min(s.rd[s.p], s.rounds - 1) + 1;
      return {
        rows: s.sides.map((sd, i) => ({ big: s.score[i], small: s.rd[i] >= s.rounds ? 'Klaar' : `Ronde ${s.rd[i] + 1}/${s.rounds}` })),
        total: '+' + sum(s.turn.filter((x) => x.seg === t)),
        hint: s.phase === 'play' ? `Gooi op de ${t} (single + double + triple = Shanghai!)` : '', hi: [{ seg: t }],
      };
    },
    result(s, i) { return { score: s.score[i], label: String(s.score[i]) }; },
    aim(s) { const t = s.rd[s.p] + 1; const has = (m) => s.turn.some((x) => x.seg === t && x.mult === m); return has(3) ? (has(2) ? String(t) : 'D' + t) : 'T' + t; },
  };


  // ---------- 121 checkout ----------
  // Start op 121 met X pijlen. Uitgegooid = volgende keer 1 hoger. Mis = blijven / 1 lager / terug naar 121.
  const Checkout121 = {
    title: (c) => `121 checkout (${c.c121Darts || 9} pijlen)`,
    init(cfg) {
      const s = baseState(cfg);
      s.darts = cfg.c121Darts || 9; s.count = cfg.c121Count || 10; s.fail = cfg.c121Fail || 'stay'; s.base = 121;
      s.tgt = zeros(s.n, 121); s.rem = zeros(s.n, 121); s.used = zeros(s.n); s.att = zeros(s.n, 'open');
      s.k = zeros(s.n); s.hits = zeros(s.n); s.best = zeros(s.n);
      return s;
    },
    _fix(s, t) { t = Math.max(61, Math.min(170, t)); if (s.darts === 3) { let k = 0; while (!checkout(t, 3, true) && k++ < 20) t = t >= 170 ? 121 : t + 1; } return t; },
    dart(s, d) {
      const p = s.p; s.turn.push(d); s.used[p]++;
      const r = s.rem[p] - d.value;
      if (r === 0 && d.mult === 2) { s.att[p] = 'hit'; s.hits[p]++; s.best[p] = Math.max(s.best[p], s.tgt[p]); s.rem[p] = 0; s.turnEnded = true; return { ok: true, say: 'Checkout!' }; }
      if (r <= 1) { s.att[p] = 'miss'; s.turnEnded = true; return { ok: true, bust: true, say: 'Bust' }; }
      s.rem[p] = r;
      if (s.used[p] >= s.darts) { s.att[p] = 'miss'; s.turnEnded = true; return { ok: true }; }
      endIfTurnFull(s);
      return { ok: true };
    },
    next(s) {
      const p = s.p;
      if (s.att[p] === 'open') {
        s.used[p] += 3 - s.turn.length;
        if (s.used[p] >= s.darts) s.att[p] = 'miss';
        else { s.mi[p]++; s.turn = []; s.turnEnded = false; return { ok: true, say: String(s.rem[p]) }; }
      }
      const hit = s.att[p] === 'hit';
      s.tgt[p] = this._fix(s, hit ? s.tgt[p] + 1 : s.fail === 'down' ? s.tgt[p] - 1 : s.fail === 'reset' ? 121 : s.tgt[p]);
      s.k[p]++;
      s.rem[p] = s.tgt[p]; s.used[p] = 0; s.att[p] = 'open';
      const done = (i) => s.k[i] >= s.count;
      if (s.sides.every((x, i) => done(i))) { finishByScore(s, s.best, (i, b) => s.hits[i] > s.hits[b]); return { ok: true, say: hit ? '' : 'Gemist', over: true }; }
      advance(s, done);
      return { ok: true, say: (hit ? '' : 'Gemist. ') + s.rem[s.p] };
    },
    view(s) {
      const p = s.p, left = Math.min(3 - s.turn.length, s.darts - s.used[p]);
      const co = s.att[p] === 'open' && !s.turnEnded ? checkout(s.rem[p], left, true) : null;
      return {
        rows: s.sides.map((sd, i) => ({ big: s.k[i] >= s.count ? s.best[i] || '–' : s.rem[i], small: `Doel ${s.tgt[i]} · ${s.hits[i]}× uit · hoogste ${s.best[i] || '–'} · poging ${Math.min(s.k[i] + 1, s.count)}/${s.count}` })),
        total: s.att[p] === 'hit' ? 'CHECKOUT' : s.att[p] === 'miss' ? 'GEMIST' : `${s.darts - s.used[p]} pijlen over`,
        hint: co ? 'Uitgooi: ' + co.join(' · ') : '',
        hi: co ? [specOf(co[0])] : [],
      };
    },
    aim(s) { const p = s.p; return x01Aim(s.rem[p], Math.min(3 - s.turn.length, s.darts - s.used[p]), true); },
    result(s, i) { return { score: s.best[i], label: `hoogste ${s.best[i] || '–'}, ${s.hits[i]}/${s.count} uit` }; },
  };

  const RULES = { x01: X01, cricket: Cricket, bobs27: Bobs27, halveit: HalveIt, randomco: RandomCheckout, atc: AroundClock, shanghai: Shanghai, co121: Checkout121 };
  const GAME_NAMES = { x01: 'X01 (301/501/701)', cricket: 'Cricket', bobs27: "Bob's 27", halveit: 'Halve It', randomco: 'Random checkout', atc: 'Around the Clock', shanghai: 'Shanghai', co121: '121 checkout' };

  // ---------- Engine: acties opslaan en opnieuw afspelen ----------
  class Engine {
    constructor(cfg, actions) {
      this.cfg = cfg; this.R = RULES[cfg.game];
      this.actions = actions || [];
      this.rebuild();
    }
    static from(o) { return new Engine(o.cfg, o.actions); }
    toJSON() { return { cfg: this.cfg, actions: this.actions }; }

    rebuild() {
      const s = this.R.init(this.cfg);
      s._cur = []; s._prev = null; s._visits = []; s._v = null;
      const kept = [];
      let last = null;
      for (const a of this.actions) {
        const ev = this._apply(s, a, kept.length);
        if (ev.ok) { kept.push(a); last = ev; }
      }
      this.actions = kept; this.state = s;
      return last;
    }

    _apply(s, a, idx) {
      if (a.t === 'dart') {
        if (s.phase !== 'play') return { ok: false, reason: s.phase === 'legover' ? 'Leg is uit' : 'Spel is afgelopen' };
        if (s.turnEnded || s.turn.length >= 3) return { ok: false, reason: 'Beurt is klaar — haal je darts weg' };
        const who = s.p, m = thrower(s);
        if (!s._v) s._v = { side: who, pid: m.pid || null, name: m.name, bot: m.bot || 0, darts: [], leg: s.m ? s.m.legNo : 0 };
        const ev = this.R.dart(s, a.d);
        if (ev.ok) {
          s._cur.push(idx); s._curSide = who; s._v.darts.push(a.d);
          if (ev.bust) s._v.bust = true;
          if (ev.legWon || ev.over) { s._v.win = true; s._visits.push(s._v); s._v = null; }
        }
        return ev;
      }
      if (a.t === 'next') {
        if (s.phase !== 'play') return { ok: false };
        const who = s.p, m = thrower(s), name = m.name;
        const v = s._v || { side: who, pid: m.pid || null, name, bot: m.bot || 0, darts: [], leg: s.m ? s.m.legNo : 0 };
        const ev = this.R.next(s);
        if (ev.ok) { s._prev = { idx: s._cur, side: who, name }; s._cur = []; s._visits.push(v); s._v = null; }
        return ev;
      }
      if (a.t === 'leg') {
        if (s.phase !== 'legover' || !this.R.newLeg) return { ok: false };
        const who = s.p, name = thrower(s).name;
        const ev = this.R.newLeg(s);
        s._prev = { idx: s._cur, side: who, name }; s._cur = [];
        return ev;
      }
      return { ok: false };
    }

    act(a) {
      const ev = this._apply(this.state, a, this.actions.length);
      if (ev.ok) this.actions.push(a);
      return ev;
    }
    dart(d) { return this.act({ t: 'dart', d }); }
    next() { return this.act({ t: 'next' }); }
    newLeg() { return this.act({ t: 'leg' }); }
    undo() { if (!this.actions.length) return; this.actions.pop(); this.rebuild(); }
    // Pijl op actie-index idx vervangen (d = nieuwe dart) of verwijderen (d = null)
    edit(idx, d) {
      if (!this.actions[idx] || this.actions[idx].t !== 'dart') return null;
      if (d) this.actions[idx] = { t: 'dart', d }; else this.actions.splice(idx, 1);
      return this.rebuild();
    }
    get thrower() { return thrower(this.state); }
    get full() { const s = this.state; return s.phase !== 'play' || s.turnEnded || s.turn.length >= 3; }
    curDarts() { return this.state._cur.map((i) => ({ idx: i, d: this.actions[i].d })); }
    prevDarts() { const p = this.state._prev; return p ? p.idx.map((i) => ({ idx: i, d: this.actions[i].d })) : []; }
    view() { return this.R.view(this.state); }
    aim() { return this.R.aim(this.state); }
  }

  // ---------- Samenvatting voor statistieken ----------
  // Per (menselijke) speler: alle pijlen met positie, plus spel-specifieke cijfers.
  function summarize(eng, meta) {
    const s = eng.state, cfg = eng.cfg, CRs = [20, 19, 18, 17, 16, 15, 25];
    const out = {
      id: cfg.gameId, date: meta && meta.date || Date.now(), game: cfg.game, title: eng.R.title(cfg),
      sides: s.sides.map((sd, i) => ({ name: sd.name, members: sd.members.map((m) => ({ pid: m.pid || null, name: m.name, bot: m.bot || 0 })), result: eng.R.result ? eng.R.result(s, i) : null })),
      winner: s.winner, players: {},
    };
    for (const v of s._visits) {
      if (v.bot || !v.pid) continue;
      const P = out.players[v.pid] || (out.players[v.pid] = { name: v.name, side: v.side, won: v.side === s.winner, darts: [], visits: 0, thrown: 0, pts: 0, t100: 0, t140: 0, t180: 0, high: 0, co: 0, marks: 0 });
      P.visits++;
      const n = v.win ? v.darts.length : 3;
      P.thrown += n;
      v.darts.forEach((d) => { if (d.x !== undefined && d.x !== null && !d.manual) P.darts.push([Math.round(d.x * 10) / 10, Math.round(d.y * 10) / 10, d.label]); });
      if (cfg.game === 'x01') {
        const pts = v.bust ? 0 : v.darts.reduce((a, d) => a + d.value, 0);
        P.pts += pts; P.high = Math.max(P.high, pts);
        if (pts >= 100) P.t100++; if (pts >= 140) P.t140++; if (pts === 180) P.t180++;
        if (v.win) P.co = Math.max(P.co, pts);
      }
      if (cfg.game === 'cricket') P.marks += v.darts.reduce((a, d) => a + (CRs.includes(d.seg) ? d.mult : 0), 0);
    }
    Object.values(out.players).forEach((P) => { const r = out.sides[P.side].result; P.score = r ? r.score : null; P.label = r ? r.label : ''; });
    return out;
  }

  // ---------- Bot ----------
  // Spreiding (mm, standaardafwijking) per niveau. Gekalibreerd zodat het 501-gemiddelde ongeveer klopt.
  const BOT_SIGMA = { 1: 24.7, 2: 18.9, 3: 15.1, 4: 13, 5: 10.5, 6: 8.9, 7: 7.7, 8: 6.2, 9: 5, 10: 4 };
  // Gemeten 3-dart gemiddelde in 501 (simulatie, 300 legs per niveau)
  const BOT_AVG = { 1: 30, 2: 40, 3: 50, 4: 60, 5: 70, 6: 80, 7: 90, 8: 100, 9: 110, 10: 119 };
  function gauss(R) { let u = 0, v = 0; while (u === 0) u = R(); while (v === 0) v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function botThrow(label, level, R) {
    R = R || Math.random;
    const sig = BOT_SIGMA[level] || 25;
    let aim;
    if (label === 'MIS') aim = [0, 240];
    else { const d = labelToDart(label); aim = G.positionFor(d.seg, d.mult) || [0, 0]; }
    const x = aim[0] + gauss(R) * sig, y = aim[1] + gauss(R) * sig;
    const s = G.score(x, y);
    return { seg: s.seg, mult: s.mult, value: s.value, label: s.label, x, y, bot: true };
  }

  const api = { Engine, RULES, GAME_NAMES, summarize, checkout, labelToDart, botThrow, BOT_SIGMA, BOT_AVG, colourOf, rng };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Games = api;
})(typeof window !== 'undefined' ? window : globalThis);
