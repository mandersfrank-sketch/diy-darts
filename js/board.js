// board.js — scorebord (iPad/tablet): spellen, teams, bots, correctie en verbinding met de camera
(function () {
  'use strict';
  const G = window.Geom, $ = (id) => document.getElementById(id);
  const LS_GAME = 'diydarts.game.v2', LS_CODE = 'diydarts.code.v1', LS_SETUP = 'diydarts.setup.v2';

  const DEFAULT_SETUP = {
    game: 'x01', start: 501, doubleOut: true, matchMode: 'legs', bestOf: 1,
    cricketNoScore: false, halveRandom: false, rcLo: 2, rcHi: 170, rcDarts: 9, rcCount: 10, atcMode: 'any', shRounds: 7, c121Darts: 9, c121Count: 10, c121Fail: 'stay',
    teams: false, voice: true,
    players: [{ name: 'Frank', bot: 0, team: 1 }, { name: 'Bot', bot: 5, team: 2 }],
  };
  let setup = Object.assign({}, DEFAULT_SETUP, readJSON(LS_SETUP) || {});
  let eng = null;
  try { const g = readJSON(LS_GAME); if (g && g.cfg) eng = Games.Engine.from(g); } catch (e) { eng = null; }

  function readJSON(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save() {
    try { localStorage.setItem(LS_GAME, JSON.stringify(eng)); } catch (e) { /* */ }
    // Klaar? Dan in de statistieken zetten. (Weer ongedaan gemaakt? Dan er weer uit.)
    if (!eng || !eng.cfg.gameId) return;
    if (eng.state.phase === 'over') Store.upsertGame(Games.summarize(eng, { date: eng.cfg.startedAt }));
    else Store.removeGame(eng.cfg.gameId);
  }

  // ---------- verbinding ----------
  let code = localStorage.getItem(LS_CODE) || Net.makeCode();
  let host;
  function startHost() {
    if (host) host.destroy();
    localStorage.setItem(LS_CODE, code);
    $('code').textContent = code;
    host = new Net.Host(code, onMsg, (st, txt) => { $('netDot').className = 'dot ' + st; $('netText').textContent = txt; if (st === 'ok') pushState(); });
  }
  $('newCodeBtn').onclick = () => { code = Net.makeCode(); startHost(); };
  startHost();

  function onMsg(m) {
    if (!eng) return;
    if (m.type === 'dart') {
      if (eng.thrower.bot) { toast('De bot is aan de beurt'); return; }
      const d = { seg: m.seg, mult: m.mult, value: m.value, label: m.label, x: m.x, y: m.y };
      handle(eng.dart(d));
    } else if (m.type === 'takeout') {
      if (eng.state.phase === 'play' && !eng.thrower.bot && eng.curDarts().length) doNext();
    }
  }

  // ---------- acties ----------
  function handle(ev) {
    if (!ev) { render(); return; }
    if (!ev.ok) { if (ev.reason) toast(ev.reason); render(); return; }
    if (ev.say) speak(ev.say);
    if (ev.bust) toast('BUST');
    save(); render();
    if (ev.legWon || ev.over || eng.state.phase === 'over') showEnd(ev);
    scheduleBot();
  }
  function doNext() { if (!eng || eng.state.phase !== 'play') return; handle(eng.next()); }

  $('nextBtn').onclick = doNext;
  $('missBtn').onclick = () => { if (eng) handle(eng.dart(G.dart(0, 0))); };
  $('addBtn').onclick = () => openEdit(null);
  $('undoBtn').onclick = () => { if (!eng) return; stopBot(); eng.undo(); hideEnd(); save(); render(); scheduleBot(true); };
  $('setupBtn').onclick = openSetup;

  // ---------- einde leg / spel ----------
  function showEnd(ev) {
    const s = eng.state, w = s.winner;
    const over = s.phase === 'over';
    $('winKind').textContent = over ? (eng.R.legs ? 'Wedstrijd gewonnen!' : 'Einde spel') : ev.setWon ? 'Set gewonnen!' : 'Game shot!';
    $('winName').textContent = w !== null && w !== undefined ? s.sides[w].name : '';
    const v = eng.view();
    $('winInfo').textContent = s.sides.map((sd, i) => {
      if (over && eng.R.result) return `${sd.name}: ${eng.R.result(s, i).label}`;
      return `${sd.name}: ${v.rows[i].big}${v.rows[i].small ? ' (' + v.rows[i].small + ')' : ''}`;
    }).join(' — ');
    $('nextLeg').style.display = over ? 'none' : '';
    $('again').style.display = over ? '' : 'none';
    $('toSetup').style.display = over ? '' : 'none';
    $('winModal').classList.add('show');
  }
  function hideEnd() { $('winModal').classList.remove('show'); }
  $('undoWin').onclick = () => { stopBot(); eng.undo(); hideEnd(); save(); render(); };
  $('nextLeg').onclick = () => { hideEnd(); handle(eng.newLeg()); };
  $('again').onclick = () => { hideEnd(); startEngine(Object.assign({}, eng.cfg, { seed: Date.now() % 1e9, gameId: 'g' + Date.now().toString(36), startedAt: Date.now() })); };
  $('toSetup').onclick = () => { hideEnd(); openSetup(); };

  // ---------- bot ----------
  let botTimer = null;
  function stopBot() { clearTimeout(botTimer); botTimer = null; }
  function scheduleBot(slow) {
    stopBot();
    if (!eng || eng.state.phase !== 'play' || !eng.thrower.bot) return;
    if (document.querySelector('.modal.show')) { botTimer = setTimeout(() => scheduleBot(), 800); return; }
    botTimer = setTimeout(() => {
      botTimer = null;
      if (!eng || eng.state.phase !== 'play' || !eng.thrower.bot) return;
      if (document.querySelector('.modal.show')) { scheduleBot(); return; }
      if (eng.full) { doNext(); return; }
      handle(eng.dart(Games.botThrow(eng.aim(), eng.thrower)));
    }, eng.full ? 1600 : slow ? 1500 : 900);
  }

  // ---------- pijl verbeteren ----------
  let editIdx = null, editMult = 1;
  function openEdit(idx) {
    if (!eng) return;
    editIdx = idx;
    const d = idx === null ? null : eng.actions[idx].d;
    $('editTitle').textContent = idx === null ? 'Pijl invoeren' : `Pijl verbeteren (nu: ${d.label})`;
    $('delDart').style.display = idx === null ? 'none' : '';
    // alternatieven rond de herkende plek
    const alts = d ? alternatives(d) : ['T20', '20', 'D20', 'T19', '19', 'BULL', '25'];
    $('alts').innerHTML = '';
    alts.forEach((l) => {
      const b = document.createElement('button'); b.textContent = l;
      b.onclick = () => applyEdit(withPos(Games.labelToDart(l)));
      $('alts').appendChild(b);
    });
    const miss = document.createElement('button'); miss.textContent = 'MIS'; miss.onclick = () => applyEdit(G.dart(0, 0));
    $('alts').appendChild(miss);
    $('altLabel').textContent = d ? 'Bedoelde je:' : 'Snel kiezen:';
    editMult = 1; document.querySelectorAll('.mults button').forEach((x) => x.classList.toggle('sel', x.dataset.m === '1'));
    $('kpDetails').open = false;
    drawTapMarker(d);
    $('editModal').classList.add('show');
  }
  function withPos(d) { const p = G.positionFor(d.seg, d.mult); if (p) { d.x = p[0]; d.y = p[1]; } d.manual = true; return d; }
  function alternatives(d) {
    let x = d.x, y = d.y;
    if (x === undefined || x === null) { const p = G.positionFor(d.seg, d.mult); if (!p) return ['T20', '20', 'D20', 'BULL']; [x, y] = p; }
    const seen = new Set();
    const add = (l) => { if (l && l !== d.label && l !== 'MIS' && !seen.has(l)) seen.add(l); };
    // 1. wat er vlak naast de herkende plek ligt
    for (const r of [3, 6, 9, 13]) for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      add(G.score(x + r * Math.cos(a), y + r * Math.sin(a)).label);
    }
    // 2. zelfde getal in een andere ring, en de buurgetallen
    if (d.seg && d.seg !== 25) {
      const i = G.SEGMENTS.indexOf(d.seg), L = G.SEGMENTS[(i + 19) % 20], Rr = G.SEGMENTS[(i + 1) % 20];
      [3, 2, 1].forEach((m) => add(G.makeLabel(d.seg, m)));
      [L, Rr].forEach((n) => add(G.makeLabel(n, d.mult || 1)));
      [L, Rr].forEach((n) => add(G.makeLabel(n, 1)));
    } else if (d.seg === 25) { add('BULL'); add('25'); }
    return [...seen].slice(0, 8);
  }
  function applyEdit(d) {
    $('editModal').classList.remove('show');
    stopBot();
    if (editIdx === null) handle(eng.dart(d));
    else { const ev = eng.edit(editIdx, d); hideEnd(); save(); render(); if (ev && (ev.legWon || ev.over)) showEnd(ev); scheduleBot(true); }
  }
  $('delDart').onclick = () => { $('editModal').classList.remove('show'); stopBot(); eng.edit(editIdx, null); hideEnd(); save(); render(); scheduleBot(true); };
  $('editClose').onclick = () => $('editModal').classList.remove('show');
  document.querySelectorAll('.mults button').forEach((b) => {
    b.onclick = () => { editMult = +b.dataset.m; document.querySelectorAll('.mults button').forEach((x) => x.classList.toggle('sel', x === b)); };
  });
  for (let s = 1; s <= 20; s++) $('keypad').appendChild(keyBtn(String(s), s));
  $('keypad').appendChild(keyBtn('Bull', 25));
  function keyBtn(txt, seg) {
    const b = document.createElement('button'); b.textContent = txt;
    b.onclick = () => {
      if (seg === 25 && editMult === 3) { toast('Triple bull bestaat niet'); return; }
      applyEdit(withPos(G.dart(seg, editMult)));
    };
    return b;
  }
  // tikken op het bord
  $('tapBoard').addEventListener('click', (e) => {
    const svg = $('tapBoard'), pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM().inverse());
    const x = q.x, y = -q.y, s = G.score(x, y);
    applyEdit({ seg: s.seg, mult: s.mult, value: s.value, label: s.label, x, y });
  });

  // ---------- nieuw spel ----------
  const GAME_OPTS = {
    x01: () => `
      <label>Startscore <select data-k="start" data-num>${[301, 501, 701].map((v) => opt(v, setup.start)).join('')}</select></label>
      <label><input type="checkbox" data-k="doubleOut" ${setup.doubleOut ? 'checked' : ''}> Double out</label>` + matchOpts(),
    cricket: () => `<label><input type="checkbox" data-k="cricketNoScore" ${setup.cricketNoScore ? 'checked' : ''}> No score (alleen sluiten)</label>` + matchOpts(),
    bobs27: () => `<div class="muted small">Start met 27. Ronde 1–20: gooi op D1 t/m D20, daarna de bull. Raak = + de waarde, niks raak = − de waarde. Onder 0 = af.</div>`,
    halveit: () => `<label>Volgorde <select data-k="halveRandom" data-bool>${opt2('false', 'Standaard (20, Double, 19, Triple…)', String(setup.halveRandom))}${opt2('true', 'Random volgorde', String(setup.halveRandom))}</select></label>
      <div class="muted small">12 rondes zoals DartCounter. Niks gescoord in een ronde = je totaal wordt gehalveerd.</div>`,
    randomco: () => `<label>Bereik <select data-k="rcRange">${[['2-40', 'Makkelijk (2–40)'], ['41-80', '41–80'], ['81-120', '81–120'], ['121-170', 'Moeilijk (121–170)'], ['2-170', 'Alles (2–170)']].map(([v, t]) => opt2(v, t, setup.rcLo + '-' + setup.rcHi)).join('')}</select></label>
      <label>Pijlen per checkout <select data-k="rcDarts" data-num>${[3, 6, 9].map((v) => opt(v, setup.rcDarts)).join('')}</select></label>
      <label>Aantal checkouts <select data-k="rcCount" data-num>${[5, 10, 20].map((v) => opt(v, setup.rcCount)).join('')}</select></label>`,
    atc: () => `<label>Doelen <select data-k="atcMode">${opt2('any', 'Alles telt (single/double/triple)', setup.atcMode)}${opt2('double', 'Alleen doubles', setup.atcMode)}${opt2('treble', 'Alleen triples', setup.atcMode)}</select></label>`,
    co121: () => `<label>Pijlen per poging <select data-k="c121Darts" data-num>${[3, 6, 9].map((v) => opt(v, setup.c121Darts)).join('')}</select></label>
      <label>Aantal pogingen <select data-k="c121Count" data-num>${[5, 10, 20].map((v) => opt(v, setup.c121Count)).join('')}</select></label>
      <label>Bij mis <select data-k="c121Fail">${opt2('stay', 'Zelfde getal opnieuw', setup.c121Fail)}${opt2('down', '1 lager', setup.c121Fail)}${opt2('reset', 'Terug naar 121', setup.c121Fail)}</select></label>
      <div class="muted small">Start op 121. Uitgegooid (double out) = volgende poging 1 hoger.</div>`,
    shanghai: () => `<label>Rondes <select data-k="shRounds" data-num>${[7, 20].map((v) => opt(v, setup.shRounds)).join('')}</select></label>
      <div class="muted small">Ronde 1 op de 1, ronde 2 op de 2, enz. Single + double + triple van het getal in één beurt = Shanghai = direct gewonnen.</div>`,
  };
  function opt(v, cur) { return `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${v}</option>`; }
  function opt2(v, t, cur) { return `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${t}</option>`; }
  function matchOpts() {
    const bo = setup.matchMode === 'sets' ? [1, 3, 5, 7, 9] : [1, 3, 5, 7, 9, 11, 13];
    return `<label>Format <select data-k="matchMode">${opt2('legs', 'Legs', setup.matchMode)}${opt2('sets', 'Sets (set = best of 5 legs)', setup.matchMode)}</select>
      <select data-k="bestOf" data-num>${bo.map((v) => `<option value="${v}" ${v === setup.bestOf ? 'selected' : ''}>Best of ${v}</option>`).join('')}</select></label>`;
  }

  function openSetup() {
    stopBot();
    $('voice').checked = setup.voice; $('teamsOn').checked = setup.teams;
    renderGameGrid(); renderGameOpts(); renderPlayers();
    $('setupModal').classList.add('show');
  }
  $('setupClose').onclick = () => { $('setupModal').classList.remove('show'); scheduleBot(); };
  function renderGameGrid() {
    $('gameGrid').innerHTML = '';
    Object.entries(Games.GAME_NAMES).forEach(([k, name]) => {
      const b = document.createElement('button'); b.textContent = name; b.className = k === setup.game ? 'sel' : '';
      b.onclick = () => { setup.game = k; renderGameGrid(); renderGameOpts(); };
      $('gameGrid').appendChild(b);
    });
  }
  function renderGameOpts() {
    $('gameOpts').innerHTML = GAME_OPTS[setup.game]();
    $('gameOpts').querySelectorAll('[data-k]').forEach((el) => {
      el.onchange = () => {
        const k = el.dataset.k;
        if (k === 'rcRange') { const [lo, hi] = el.value.split('-').map(Number); setup.rcLo = lo; setup.rcHi = hi; }
        else if (el.type === 'checkbox') setup[k] = el.checked;
        else if ('num' in el.dataset) setup[k] = +el.value;
        else if ('bool' in el.dataset) setup[k] = el.value === 'true';
        else setup[k] = el.value;
        if (k === 'matchMode') { if (setup.bestOf > 9) setup.bestOf = 5; renderGameOpts(); }
      };
    });
  }
  const BOT_LEVELS = Games.BOT_LEVELS;
  function renderSaved() {
    const box = $('savedPlayers'); box.innerHTML = '';
    const inGame = new Set(setup.players.map((p) => (p.name || '').trim().toLowerCase()));
    const list = Store.players().sort((a, b) => (b.last || 0) - (a.last || 0));
    $('savedWrap').style.display = list.length ? '' : 'none';
    list.forEach((pl) => {
      const b = document.createElement('button');
      b.textContent = (inGame.has(pl.name.toLowerCase()) ? '✓ ' : '+ ') + pl.name;
      b.className = inGame.has(pl.name.toLowerCase()) ? 'sel' : '';
      b.onclick = () => {
        const i = setup.players.findIndex((p) => (p.name || '').trim().toLowerCase() === pl.name.toLowerCase());
        if (i >= 0) { if (setup.players.length > 1) setup.players.splice(i, 1); }
        else if (setup.players.length < 8) {
          // vervang een lege "Speler N" als die er is
          const j = setup.players.findIndex((p) => !p.bot && /^Speler \d+$/.test(p.name || ''));
          const np = { name: pl.name, bot: 0, team: (setup.players.length % 2) + 1 };
          if (j >= 0) setup.players[j] = Object.assign(np, { team: setup.players[j].team }); else setup.players.push(np);
        }
        renderPlayers();
      };
      box.appendChild(b);
    });
  }
  function renderPlayers() {
    renderSaved();
    const box = $('setupPlayers'); box.innerHTML = '';
    setup.players.forEach((pl, i) => {
      const row = document.createElement('div'); row.className = 'prow';
      row.innerHTML = `<input type="text" value="${esc(pl.name)}" placeholder="Naam">
        <select class="ptype"><option value="0" ${!pl.bot ? 'selected' : ''}>Mens</option>${BOT_LEVELS.map((l) => `<option value="${l}" ${pl.bot === l ? 'selected' : ''}>Bot ${l} · ~${Games.BOT_AVG[l]} gem. · ${Math.round(Games.BOT_TABLE[l].dbl)}% doubles</option>`).join('')}<option value="99" ${pl.bot === 99 ? 'selected' : ''}>Eigen bot…</option></select>
        <select class="pteam" style="${setup.teams ? '' : 'display:none'}">${[1, 2, 3, 4].map((t) => `<option value="${t}" ${pl.team === t ? 'selected' : ''}>Team ${t}</option>`).join('')}</select>
        <button class="ghost">✕</button>`;
      const [inp, type, team, del] = row.children;
      if (pl.bot === 99) {
        const cb = document.createElement('div'); cb.className = 'custombot';
        cb.innerHTML = `<label>Gemiddelde <input type="number" min="20" max="120" step="1" value="${pl.botAvg || 60}"></label>
          <label>Doubles raak % <input type="number" min="3" max="45" step="1" value="${pl.botDbl || 20}"></label>`;
        const [a, d] = cb.querySelectorAll('input');
        if (!pl.botAvg) { pl.botAvg = 60; pl.botDbl = 20; }
        a.onchange = () => { pl.botAvg = Math.max(20, Math.min(120, +a.value || 60)); a.value = pl.botAvg; };
        d.onchange = () => { pl.botDbl = Math.max(3, Math.min(45, +d.value || 20)); d.value = pl.botDbl; };
        setTimeout(() => row.after(cb));
      }
      inp.oninput = () => (pl.name = inp.value);
      inp.onchange = () => renderSaved();
      type.onchange = () => {
        pl.bot = +type.value;
        if (pl.bot && (!pl.name || /^(Speler \d+|Bot( \d+)?|Eigen bot)$/.test(pl.name))) { pl.name = pl.bot === 99 ? 'Eigen bot' : 'Bot ' + pl.bot; }
        renderPlayers();
      };
      team.onchange = () => { pl.team = +team.value; teamInfo(); };
      del.onclick = () => { if (setup.players.length > 1) { setup.players.splice(i, 1); renderPlayers(); } };
      box.appendChild(row);
    });
    teamInfo();
  }
  function teamInfo() {
    if (!setup.teams) { $('teamInfo').textContent = ''; return; }
    const sides = buildSides();
    $('teamInfo').textContent = sides.length < 2 ? 'Zet spelers in minstens 2 verschillende teams.' : 'Teams gooien om de beurt; binnen een team wisselen de spelers elkaar af.';
  }
  $('teamsOn').onchange = () => { setup.teams = $('teamsOn').checked; if (setup.teams) setup.players.forEach((p, i) => { if (!p.team) p.team = (i % 2) + 1; }); renderPlayers(); };
  $('addPlayer').onclick = () => { if (setup.players.length < 8) { setup.players.push({ name: 'Speler ' + (setup.players.length + 1), bot: 0, team: (setup.players.length % 2) + 1 }); renderPlayers(); } };
  $('addBot').onclick = () => { if (setup.players.length < 8) { setup.players.push({ name: 'Bot 10', bot: 10, team: (setup.players.length % 2) + 1 }); renderPlayers(); } };

  function buildSides(withIds) {
    const pls = setup.players.map((p, i) => ({ name: (p.name || '').trim() || 'Speler ' + (i + 1), bot: p.bot || 0, botAvg: p.botAvg, botDbl: p.botDbl, team: p.team || 1 }));
    if (withIds) pls.forEach((p) => { if (!p.bot) p.pid = Store.ensurePlayer(p.name).id; });
    const mem = (p) => ({ name: p.name, bot: p.bot, pid: p.pid, botAvg: p.botAvg, botDbl: p.botDbl });
    if (!setup.teams) return pls.map((p) => ({ name: p.name, members: [mem(p)] }));
    const teams = [];
    [1, 2, 3, 4].forEach((t) => {
      const ms = pls.filter((p) => p.team === t);
      if (ms.length) teams.push({ name: ms.map((m) => m.name).join(' & '), members: ms.map(mem) });
    });
    return teams;
  }

  $('startGame').onclick = () => {
    setup.voice = $('voice').checked;
    if (setup.teams && buildSides().length < 2) { toast('Minstens 2 teams nodig'); return; }
    const sides = buildSides(true);
    localStorage.setItem(LS_SETUP, JSON.stringify(setup));
    const cfg = {
      game: setup.game, sides, seed: Date.now() % 1e9,
      start: setup.start, doubleOut: setup.doubleOut, matchMode: setup.matchMode, bestOf: setup.bestOf,
      cricketNoScore: setup.cricketNoScore, halveRandom: setup.halveRandom,
      rcLo: setup.rcLo, rcHi: setup.rcHi, rcDarts: setup.rcDarts, rcCount: setup.rcCount, atcMode: setup.atcMode, shRounds: setup.shRounds,
      c121Darts: setup.c121Darts, c121Count: setup.c121Count, c121Fail: setup.c121Fail,
      gameId: 'g' + Date.now().toString(36), startedAt: Date.now(),
    };
    $('setupModal').classList.remove('show');
    startEngine(cfg);
  };
  function startEngine(cfg) {
    stopBot();
    eng = new Games.Engine(cfg);
    host.send({ type: 'reset' });
    save(); render(); scheduleBot(true);
  }

  // ---------- tekenen ----------
  function render() {
    if (!eng) return;
    const s = eng.state, v = eng.view();
    $('gameTitle').textContent = eng.R.title(eng.cfg);
    $('matchSub').textContent = v.sub || '';
    $('players').innerHTML = s.sides.map((sd, i) => {
      const active = i === s.p && s.phase === 'play';
      const cur = sd.members[s.mi[i] % sd.members.length];
      const mem = sd.members.length > 1 ? `<div class="members">${sd.members.map((m) => (m === cur && active ? `<b>${esc(m.name)}</b>` : esc(m.name))).join(' · ')}</div>` : '';
      const bm = sd.members.length === 1 && sd.members[0].bot ? sd.members[0] : null;
      const bot = bm ? `<span class="badge">${bm.bot === 99 ? 'BOT ~' + bm.botAvg : 'BOT ' + bm.bot}</span>` : '';
      return `<div class="player ${active ? 'active' : ''}">
        <div><div class="name">${esc(sd.name)}${bot}</div>${mem}<div class="meta">${esc(v.rows[i].small || '')}</div></div>
        <div class="left">${v.rows[i].big}</div></div>`;
    }).join('');
    const th = eng.thrower;
    $('turnName').textContent = s.phase === 'play' ? th.name + (th.bot ? ' 🤖' : '') : '—';
    $('turnSum').innerHTML = v.total === 'BUST' ? '<span class="bust">BUST</span>' : esc(v.total || '');
    const cur = eng.curDarts();
    $('darts3').innerHTML = [0, 1, 2].map((i) => {
      const c = cur[i];
      return `<div class="dartchip ${c ? 'filled' : ''} ${c && c.d.bot ? 'bot' : ''}" data-idx="${c ? c.idx : ''}">${c ? c.d.label : '·'}</div>`;
    }).join('');
    $('darts3').querySelectorAll('.dartchip.filled').forEach((el) => (el.onclick = () => openEdit(+el.dataset.idx)));
    $('hint').textContent = v.hint || '';
    const prev = eng.prevDarts(), pinfo = s._prev;
    $('prevRow').innerHTML = prev.length ? `Vorige beurt (${esc(pinfo.name)}): ` : '';
    prev.forEach((c) => { const b = document.createElement('button'); b.textContent = c.d.label; b.onclick = () => openEdit(c.idx); $('prevRow').appendChild(b); });
    if (prev.length) $('prevRow').appendChild(Object.assign(document.createElement('span'), { textContent: '← tik om te verbeteren', className: 'small' }));
    // tabellen
    if (v.table) { $('tablePanel').style.display = ''; $('gameTable').innerHTML = tableHTML(v.table); } else $('tablePanel').style.display = 'none';
    if (v.stats) { $('statsPanel').style.display = ''; $('stats').innerHTML = tableHTML({ head: ['', ...v.stats.head], rows: v.stats.rows.map((r, i) => [s.sides[i].name, ...r]) }); } else $('statsPanel').style.display = 'none';
    drawMarkers(cur.map((c) => c.d));
    highlight(s.phase === 'play' ? v.hi || [] : []);
    pushState();
  }
  function tableHTML(t) {
    return '<tr>' + t.head.map((h) => `<th>${esc(h)}</th>`).join('') + '</tr>' + t.rows.map((r) => '<tr>' + r.map((c) => `<td>${esc(c)}</td>`).join('') + '</tr>').join('');
  }
  function pushState() {
    if (!eng || !host) return;
    const s = eng.state, v = eng.view();
    const txt = s.phase === 'play' ? `${eng.thrower.name}${eng.thrower.bot ? ' (bot)' : ''}: ${v.rows[s.p].big} · ${eng.curDarts().map((c) => c.d.label).join(' ')} ${v.hint || ''}` : 'Leg/spel afgelopen';
    host.send({ type: 'state', text: txt.slice(0, 80), full: eng.full });
  }
  function esc(x) { return String(x === undefined || x === null ? '' : x).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); }

  // ---------- dartbord (SVG) ----------
  const main = BoardSVG.draw($('svgBoard'));
  const tap = BoardSVG.draw($('tapBoard'));
  const highlight = (specs) => BoardSVG.highlight(main, specs);
  const drawMarkers = (darts) => BoardSVG.markers(main, darts);
  const drawTapMarker = (d) => BoardSVG.markers(tap, d ? [d] : [], false);

  // ---------- geluid & meldingen ----------
  function speak(txt) {
    if (!setup.voice || !('speechSynthesis' in window) || !txt) return;
    try { const u = new SpeechSynthesisUtterance(txt); u.lang = 'nl-NL'; u.rate = 1.05; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) { /* */ }
  }
  let toastT;
  function toast(t) { const e = $('toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => (e.style.display = 'none'), 1800); }

  if (eng) { render(); if (eng.state.phase !== 'play') showEnd({}); scheduleBot(true); } else openSetup();
})();
