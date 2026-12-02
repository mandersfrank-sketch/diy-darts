// stats.js — statistieken per opgeslagen speler
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const GN = Games.GAME_NAMES;
  let sel = new URLSearchParams(location.search).get('p') || localStorage.getItem('diydarts.statsSel') || null;
  const heatBoard = BoardSVG.draw($('heat'), { dim: true });

  $('period').onchange = render;
  $('heatGame').onchange = render;

  function esc(x) { return String(x === undefined || x === null ? '' : x).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); }
  const fmtDate = (t) => new Date(t).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }) + ' ' + new Date(t).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

  function render() {
    const players = Store.players().sort((a, b) => (b.last || 0) - (a.last || 0));
    const hist = Store.history();
    $('empty').style.display = players.length && hist.length ? 'none' : '';
    $('content').style.display = players.length ? '' : 'none';
    if (!players.length) { $('playerChips').innerHTML = ''; return; }
    if (!players.some((p) => p.id === sel)) sel = players[0].id;
    localStorage.setItem('diydarts.statsSel', sel);

    $('playerChips').innerHTML = '';
    players.forEach((p) => {
      const b = document.createElement('button'); b.textContent = p.name; b.className = p.id === sel ? 'sel' : '';
      b.onclick = () => { sel = p.id; render(); };
      $('playerChips').appendChild(b);
    });

    const days = +$('period').value, since = days ? Date.now() - days * 864e5 : 0;
    const games = hist.filter((g) => g.players[sel] && g.date >= since);
    const mine = games.map((g) => ({ g, P: g.players[sel] }));

    // ---- kerncijfers ----
    const won = mine.filter((x) => x.P.won).length;
    const x01 = mine.filter((x) => x.g.game === 'x01');
    const xs = x01.reduce((a, x) => ({ pts: a.pts + x.P.pts, n: a.n + x.P.thrown, t180: a.t180 + x.P.t180, t140: a.t140 + (x.P.t140 || 0), t100: a.t100 + x.P.t100, co: Math.max(a.co, x.P.co || 0) }), { pts: 0, n: 0, t180: 0, t140: 0, t100: 0, co: 0 });
    const gameAvgs = x01.filter((x) => x.P.thrown >= 9).map((x) => ({ t: x.g.date, v: (x.P.pts / x.P.thrown) * 3, title: x.g.title }));
    const bestAvg = gameAvgs.reduce((m, a) => Math.max(m, a.v), 0);
    const cr = mine.filter((x) => x.g.game === 'cricket').reduce((a, x) => ({ m: a.m + x.P.marks, n: a.n + x.P.thrown }), { m: 0, n: 0 });
    const allDarts = mine.reduce((a, x) => a + x.P.thrown, 0);

    const cards = [
      ['Gespeeld', games.length], ['Gewonnen', games.length ? `${won} (${Math.round((won / games.length) * 100)}%)` : '–'],
      ['X01-gemiddelde', xs.n ? ((xs.pts / xs.n) * 3).toFixed(1) : '–'], ['Beste wedstrijd-gem.', bestAvg ? bestAvg.toFixed(1) : '–'],
      ['180', xs.t180], ['140+', xs.t140], ['100+', xs.t100], ['Hoogste finish', xs.co || '–'],
      ['Cricket MPR', cr.n ? ((cr.m / cr.n) * 3).toFixed(2) : '–'], ['Pijlen gegooid', allDarts],
    ];
    $('cards').innerHTML = cards.map(([k, v]) => `<div class="card"><div class="v">${esc(v)}</div><div class="k">${esc(k)}</div></div>`).join('');

    // ---- per spel ----
    const rows = [];
    const by = (k) => mine.filter((x) => x.g.game === k);
    const best = (arr, f) => arr.reduce((m, x) => (m === null || f(x) > m ? f(x) : m), null);
    const avgOf = (arr, f) => (arr.length ? arr.reduce((a, x) => a + f(x), 0) / arr.length : null);
    const addRow = (k, list, bestTxt, avgTxt) => { if (list.length) rows.push([GN[k], list.length, list.filter((x) => x.P.won).length, bestTxt, avgTxt]); };
    addRow('x01', by('x01'), bestAvg ? `${bestAvg.toFixed(1)} gem.` : '–', xs.n ? `${((xs.pts / xs.n) * 3).toFixed(1)} gem.` : '–');
    addRow('cricket', by('cricket'), (() => { const b = best(by('cricket'), (x) => (x.P.thrown ? (x.P.marks / x.P.thrown) * 3 : 0)); return b !== null ? b.toFixed(2) + ' MPR' : '–'; })(), cr.n ? ((cr.m / cr.n) * 3).toFixed(2) + ' MPR' : '–');
    ['bobs27', 'halveit', 'shanghai'].forEach((k) => addRow(k, by(k), String(best(by(k), (x) => x.P.score)), (avgOf(by(k), (x) => x.P.score) || 0).toFixed(0)));
    addRow('co121', by('co121'), `hoogste ${best(by('co121'), (x) => x.P.score) || '–'}`, `${(avgOf(by('co121'), (x) => x.P.score) || 0).toFixed(0)}`);
    (() => { const l = by('randomco'); if (!l.length) return; let h = 0, t = 0; l.forEach((x) => { const m = /(\d+)\/(\d+)/.exec(x.P.label || ''); if (m) { h += +m[1]; t += +m[2]; } }); addRow('randomco', l, `${best(l, (x) => x.P.score)} uit`, t ? `${Math.round((h / t) * 100)}% uit` : '–'); })();
    (() => { const l = by('atc'), fin = l.filter((x) => x.P.score > -999 && x.P.score < 0); addRow('atc', l, fin.length ? `${-best(fin, (x) => x.P.score)} pijlen` : '–', fin.length ? `${(avgOf(fin, (x) => -x.P.score)).toFixed(0)} pijlen` : '–'); })();
    $('perGame').innerHTML = '<tr><th>Spel</th><th>Gespeeld</th><th>Gewonnen</th><th>Beste</th><th>Gemiddeld</th></tr>' + (rows.length ? rows.map((r) => '<tr>' + r.map((c) => `<td>${esc(c)}</td>`).join('') + '</tr>').join('') : '<tr><td colspan="5" class="muted">Nog niks</td></tr>');

    // ---- heatmap ----
    const present = [...new Set(mine.map((x) => x.g.game))];
    const cur = $('heatGame').value;
    $('heatGame').innerHTML = `<option value="">Alle spellen</option>` + present.map((k) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(GN[k])}</option>`).join('');
    const hg = present.includes(cur) ? cur : '';
    const pts = [];
    mine.forEach((x) => { if (!hg || x.g.game === hg) x.P.darts.forEach((d) => pts.push(d)); });
    BoardSVG.heatmap(heatBoard, pts);
    $('heatInfo').textContent = pts.length ? `${pts.length} pijlen met een bekende plek (handmatig ingevoerde pijlen tellen niet mee).` : 'Nog geen pijlen met een plek: gooi een spel met de camera.';

    // ---- meest geraakt ----
    const cnt = {};
    pts.forEach((d) => { cnt[d[2]] = (cnt[d[2]] || 0) + 1; });
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const maxC = top.length ? top[0][1] : 1;
    $('topHits').innerHTML = top.length ? top.map(([l, c]) => `<tr><td style="width:60px"><b>${esc(l)}</b></td><td><div class="bar" style="width:${Math.max(4, (c / maxC) * 100)}%"></div></td><td style="width:90px">${c} · ${Math.round((c / pts.length) * 100)}%</td></tr>`).join('') : '<tr><td class="muted">Nog geen data</td></tr>';

    // ---- gemiddelde per wedstrijd (lijn) ----
    drawAvgChart(gameAvgs.slice(-30));

    // ---- laatste spellen ----
    const rec = mine.slice().reverse().slice(0, 25);
    $('recent').innerHTML = '<tr><th>Datum</th><th>Spel</th><th></th><th>Resultaat</th><th>Tegen</th></tr>' + (rec.length ? rec.map((x) => {
      const opp = x.g.sides.filter((s, i) => i !== x.P.side).map((s) => s.name).join(', ') || 'solo';
      const avg = x.g.game === 'x01' && x.P.thrown ? ` · gem. ${((x.P.pts / x.P.thrown) * 3).toFixed(1)}` : x.g.game === 'cricket' && x.P.thrown ? ` · ${((x.P.marks / x.P.thrown) * 3).toFixed(2)} MPR` : '';
      return `<tr><td>${fmtDate(x.g.date)}</td><td>${esc(x.g.title)}</td><td class="${x.P.won ? 'won' : 'lost'}">${x.g.sides.length > 1 ? (x.P.won ? 'Gewonnen' : 'Verloren') : ''}</td><td>${esc((x.P.label || '') + avg)}</td><td>${esc(opp)}</td></tr>`;
    }).join('') : '<tr><td colspan="5" class="muted">Nog niks</td></tr>');
  }

  function drawAvgChart(data) {
    const box = $('avgChart');
    if (data.length < 2) { box.innerHTML = '<div class="muted small">Minimaal 2 X01-wedstrijden nodig.</div>'; return; }
    const W = 460, H = 180, L = 34, Rr = 10, T = 10, B = 22;
    const vals = data.map((d) => d.v), lo = Math.max(0, Math.floor((Math.min(...vals) - 5) / 10) * 10), hi = Math.ceil((Math.max(...vals) + 5) / 10) * 10;
    const x = (i) => L + (i / (data.length - 1)) * (W - L - Rr), y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:520px" role="img" aria-label="X01-gemiddelde per wedstrijd">`;
    const step = Math.max(5, Math.ceil((hi - lo) / 4 / 5) * 5);
    for (let g = lo; g <= hi; g += step) svg += `<line x1="${L}" x2="${W - Rr}" y1="${y(g)}" y2="${y(g)}" stroke="#2e3a35" stroke-width="1"/><text x="${L - 6}" y="${y(g)}" fill="#93a39b" font-size="11" text-anchor="end" dominant-baseline="central">${Math.round(g)}</text>`;
    svg += `<polyline fill="none" stroke="#f2c14e" stroke-width="2" stroke-linejoin="round" points="${data.map((d, i) => x(i) + ',' + y(d.v)).join(' ')}"/>`;
    data.forEach((d, i) => { svg += `<circle cx="${x(i)}" cy="${y(d.v)}" r="4" fill="#f2c14e" stroke="#18201d" stroke-width="2"><title>${fmtDate(d.t)} · ${d.title}: ${d.v.toFixed(1)}</title></circle><circle cx="${x(i)}" cy="${y(d.v)}" r="12" fill="transparent"><title>${fmtDate(d.t)} · ${d.title}: ${d.v.toFixed(1)}</title></circle>`; });
    svg += `<text x="${L}" y="${H - 4}" fill="#93a39b" font-size="11">${new Date(data[0].t).toLocaleDateString('nl-NL')}</text><text x="${W - Rr}" y="${H - 4}" fill="#93a39b" font-size="11" text-anchor="end">${new Date(data[data.length - 1].t).toLocaleDateString('nl-NL')}</text></svg>`;
    box.innerHTML = svg;
  }

  // ---- beheer ----
  function toast(t) { const e = $('toast'); e.textContent = t; e.style.display = 'block'; setTimeout(() => (e.style.display = 'none'), 2200); }
  $('renameBtn').onclick = () => { const p = Store.players().find((x) => x.id === sel); if (!p) return; const n = prompt('Nieuwe naam', p.name); if (n) { Store.rename(sel, n); render(); } };
  $('deleteBtn').onclick = () => {
    const p = Store.players().find((x) => x.id === sel); if (!p) return;
    if (confirm(`${p.name} verwijderen, inclusief alle statistieken? Dit kan niet ongedaan worden.`)) { Store.removePlayer(sel, true); sel = null; render(); }
  };
  $('exportBtn').onclick = () => {
    const blob = new Blob([Store.exportAll()], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'diy-darts-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
  };
  $('importFile').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const r = Store.importAll(await f.text()); toast(`Teruggezet: ${r.players} spelers, ${r.games} spellen`); render(); } catch (err) { toast('Mislukt: ' + err.message); }
    e.target.value = '';
  };

  render();
})();
