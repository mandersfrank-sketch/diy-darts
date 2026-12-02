// board.js — scorebord op de tablet
(function () {
  'use strict';
  const G = window.Geom, $ = (id) => document.getElementById(id);
  const LS_GAME = 'diydarts.game.v1', LS_CODE = 'diydarts.code.v1', LS_SETUP = 'diydarts.setup.v1';

  let setup = Object.assign({ names: ['Frank', 'Speler 2'], start: 501, doubleOut: true, voice: true }, readJSON(LS_SETUP));
  let game = null;
  const saved = readJSON(LS_GAME);
  if (saved && saved.players) game = Game.X01.from(saved);

  function readJSON(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save() { try { localStorage.setItem(LS_GAME, JSON.stringify(game)); } catch (e) { /* */ } }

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
    if (!game) return;
    if (m.type === 'dart') {
      const d = { seg: m.seg, mult: m.mult, value: m.value, label: m.label, x: m.x, y: m.y, conf: m.conf };
      handleResult(game.addDart(d));
    } else if (m.type === 'takeout') {
      if (game.winner === null && game.cur.darts.length) nextPlayer();
    }
  }

  function handleResult(r) {
    if (!r.ok) { if (r.reason) toast(r.reason); render(); return; }
    if (r.finished) { save(); render(); showWin(r.turn); speak('Game shot! ' + game.players[r.turn.p].name); return; }
    if (r.bust) { toast('BUST'); speak('No score'); }
    save(); render();
  }

  function nextPlayer() {
    const t = game.next();
    if (t) speak(t.bust ? 'No score' : String(t.points));
    save(); render();
  }

  // ---------- knoppen ----------
  $('nextBtn').onclick = () => { if (game && game.winner === null) nextPlayer(); };
  $('undoBtn').onclick = () => { if (!game) return; game.undo(); $('winModal').classList.remove('show'); save(); render(); };
  $('missBtn').onclick = () => { if (game) handleResult(game.addDart(G.dart(0, 0))); };
  $('addBtn').onclick = () => openEdit(null);
  $('setupBtn').onclick = openSetup;
  $('undoWin').onclick = () => { game.undo(); $('winModal').classList.remove('show'); save(); render(); };
  $('nextLeg').onclick = () => { game.newLeg(); $('winModal').classList.remove('show'); save(); render(); };

  // ---------- dart verbeteren ----------
  let editIdx = null, editMult = 1;
  document.querySelectorAll('.mults button').forEach((b) => {
    b.onclick = () => { editMult = +b.dataset.m; document.querySelectorAll('.mults button').forEach((x) => x.classList.toggle('sel', x === b)); };
  });
  const kp = $('keypad');
  for (let s = 1; s <= 20; s++) kp.appendChild(keyBtn(String(s), s));
  kp.appendChild(keyBtn('25 / Bull', 25));
  kp.appendChild(keyBtn('Mis', 0));
  function keyBtn(txt, seg) {
    const b = document.createElement('button'); b.textContent = txt;
    b.onclick = () => {
      let mult = seg === 0 ? 0 : editMult;
      if (seg === 25 && mult === 3) { toast('Triple bull bestaat niet'); return; }
      const d = G.dart(seg, mult);
      const pos = G.positionFor(seg, mult);
      if (pos) { d.x = pos[0]; d.y = pos[1]; }
      d.manual = true;
      const r = editIdx === null ? game.addDart(d) : game.replaceDart(editIdx, d);
      $('editModal').classList.remove('show');
      handleResult(r);
    };
    return b;
  }
  function openEdit(i) {
    if (!game || game.winner !== null) return;
    editIdx = i; editMult = 1;
    document.querySelectorAll('.mults button').forEach((x) => x.classList.toggle('sel', x.dataset.m === '1'));
    $('editTitle').textContent = i === null ? 'Dart toevoegen' : `Pijl ${i + 1} verbeteren (nu: ${game.cur.darts[i].label})`;
    $('editModal').classList.add('show');
  }
  $('editClose').onclick = () => $('editModal').classList.remove('show');

  // ---------- nieuw spel ----------
  function openSetup() {
    renderSetupPlayers();
    $('startScore').value = String(setup.start);
    $('doubleOut').checked = setup.doubleOut; $('voice').checked = setup.voice;
    $('setupModal').classList.add('show');
  }
  function renderSetupPlayers() {
    $('setupPlayers').innerHTML = '';
    setup.names.forEach((n, i) => {
      const inp = document.createElement('input'); inp.type = 'text'; inp.value = n; inp.placeholder = 'Naam speler ' + (i + 1);
      inp.oninput = () => (setup.names[i] = inp.value);
      $('setupPlayers').appendChild(inp);
    });
  }
  $('addPlayer').onclick = () => { if (setup.names.length < 4) { setup.names.push('Speler ' + (setup.names.length + 1)); renderSetupPlayers(); } };
  $('remPlayer').onclick = () => { if (setup.names.length > 1) { setup.names.pop(); renderSetupPlayers(); } };
  $('startGame').onclick = () => {
    setup.start = +$('startScore').value; setup.doubleOut = $('doubleOut').checked; setup.voice = $('voice').checked;
    setup.names = setup.names.map((n, i) => n.trim() || 'Speler ' + (i + 1));
    localStorage.setItem(LS_SETUP, JSON.stringify(setup));
    game = new Game.X01({ names: setup.names, start: setup.start, doubleOut: setup.doubleOut });
    host.send({ type: 'reset' });
    $('setupModal').classList.remove('show');
    save(); render();
  };

  function showWin(t) {
    const p = game.players[t.p];
    $('winName').textContent = p.name;
    $('winInfo').textContent = `Uitgegooid met ${t.darts.map((d) => d.label).join(' ')} · legs: ${game.players.map((x) => x.name + ' ' + x.legs).join(' – ')}`;
    $('winModal').classList.add('show');
  }

  // ---------- tekenen ----------
  function render() {
    if (!game) return;
    const c = game.current();
    $('players').innerHTML = game.players.map((p, i) => {
      const st = game.stats(i);
      const left = i === game.cur.p && game.winner === null ? (c.bust ? c.rem : c.after) : game.remaining(i);
      return `<div class="player ${i === game.cur.p && game.winner === null ? 'active' : ''}">
        <div><div class="name">${esc(p.name)}</div><div class="meta">Legs ${p.legs} · gem. ${st.avg.toFixed(1)}</div></div>
        <div class="left">${left}</div></div>`;
    }).join('');
    $('turnName').textContent = game.players[game.cur.p].name;
    const darts = game.cur.darts;
    $('darts3').innerHTML = [0, 1, 2].map((i) => {
      const d = darts[i];
      return `<div class="dartchip ${d ? 'filled' : ''} ${c.bust ? 'bust' : ''}" data-i="${i}">${d ? d.label : '·'}</div>`;
    }).join('');
    $('darts3').querySelectorAll('.dartchip.filled').forEach((el) => (el.onclick = () => openEdit(+el.dataset.i)));
    $('turnSum').innerHTML = c.bust ? '<span class="bust">BUST</span>' : String(darts.reduce((s, d) => s + d.value, 0));
    let co = '';
    if (!c.bust && game.winner === null && darts.length < 3) {
      const rest = c.after, sug = Game.checkout(rest, 3 - darts.length, game.doubleOut);
      if (sug) co = 'Uitgooi: ' + sug.join(' · ');
    }
    $('checkout').textContent = co;
    drawMarkers(darts);
    renderStats();
    pushState();
  }

  function renderStats() {
    const rows = game.players.map((p, i) => { const s = game.stats(i); return `<tr><td>${esc(p.name)}</td><td>${s.avg.toFixed(1)}</td><td>${s.high}</td><td>${s.t100}</td><td>${s.t180}</td></tr>`; });
    $('stats').innerHTML = '<tr><th>Speler</th><th>Gem.</th><th>Hoogste</th><th>100+</th><th>180</th></tr>' + rows.join('');
  }

  function pushState() {
    if (!game || !host) return;
    const c = game.current();
    const left = c.bust ? c.rem : c.after;
    host.send({ type: 'state', text: `${game.players[game.cur.p].name}: ${left} over · ${game.cur.darts.map((d) => d.label).join(' ')}${c.bust ? ' BUST' : ''}` });
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); }

  // ---------- dartbord (SVG) ----------
  const svg = $('svgBoard'), NS = 'http://www.w3.org/2000/svg';
  const P = (r, a) => { const t = (a * Math.PI) / 180; return [r * Math.cos(t), -r * Math.sin(t)]; };
  function el(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); (parent || svg).appendChild(e); return e; }
  function ring(r1, r2, a1, a2, fill) {
    const p1 = P(r2, a1), p2 = P(r2, a2), p3 = P(r1, a2), p4 = P(r1, a1);
    el('path', { d: `M${p1} A${r2} ${r2} 0 0 1 ${p2} L${p3} A${r1} ${r1} 0 0 0 ${p4} Z`, fill, stroke: '#9aa', 'stroke-width': 0.6 });
  }
  function drawBoard() {
    el('circle', { cx: 0, cy: 0, r: 202, fill: '#111' });
    const R = G.R;
    for (let i = 0; i < 20; i++) {
      const c = G.segmentCenterDeg(i), a1 = c + 9, a2 = c - 9, even = i % 2 === 0;
      const single = even ? '#1b1b1b' : '#efe3c4', color = even ? '#d64541' : '#1f9d55';
      ring(R.bullOut, R.tripleIn, a1, a2, single);
      ring(R.tripleIn, R.tripleOut, a1, a2, color);
      ring(R.tripleOut, R.doubleIn, a1, a2, single);
      ring(R.doubleIn, R.doubleOut, a1, a2, color);
      const t = P(186, c);
      const tx = el('text', { x: t[0], y: t[1], fill: '#fff', 'font-size': 17, 'font-weight': 700, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
      tx.textContent = G.SEGMENTS[i];
    }
    el('circle', { cx: 0, cy: 0, r: R.bullOut, fill: '#1f9d55', stroke: '#9aa', 'stroke-width': 0.6 });
    el('circle', { cx: 0, cy: 0, r: R.bullIn, fill: '#d64541', stroke: '#9aa', 'stroke-width': 0.6 });
  }
  drawBoard();
  const markers = el('g', {});
  function drawMarkers(darts) {
    markers.innerHTML = '';
    darts.forEach((d, i) => {
      if (d.x === undefined || d.x === null) return;
      el('circle', { cx: d.x, cy: -d.y, r: 7, fill: '#f2c14e', stroke: '#000', 'stroke-width': 2 }, markers);
      const t = el('text', { x: d.x, y: -d.y, 'font-size': 10, 'font-weight': 800, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#000' }, markers);
      t.textContent = i + 1;
    });
  }

  // ---------- geluid & meldingen ----------
  function speak(txt) {
    if (!setup.voice || !('speechSynthesis' in window)) return;
    try { const u = new SpeechSynthesisUtterance(txt); u.lang = 'nl-NL'; u.rate = 1.05; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) { /* */ }
  }
  let toastT;
  function toast(t) { const e = $('toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => (e.style.display = 'none'), 1800); }

  if (game) render(); else openSetup();
})();
