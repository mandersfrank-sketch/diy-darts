// store.js — opgeslagen spelers en gespeelde spellen (in de browser van dit apparaat)
(function (root) {
  'use strict';
  const LS_P = 'diydarts.players.v1', LS_H = 'diydarts.history.v1';
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const Store = {
    players() { return read(LS_P, []); },
    savePlayers(list) { write(LS_P, list); },
    findByName(name) { const n = name.trim().toLowerCase(); return this.players().find((p) => p.name.toLowerCase() === n) || null; },
    ensurePlayer(name) {
      name = name.trim();
      let p = this.findByName(name);
      if (!p) { p = { id: newId(), name, created: Date.now() }; const l = this.players(); l.push(p); this.savePlayers(l); }
      return p;
    },
    touch(id) { const l = this.players(); const p = l.find((x) => x.id === id); if (p) { p.last = Date.now(); this.savePlayers(l); } },
    rename(id, name) {
      const l = this.players(), p = l.find((x) => x.id === id);
      if (!p || !name.trim()) return;
      p.name = name.trim(); this.savePlayers(l);
    },
    removePlayer(id, withStats) {
      this.savePlayers(this.players().filter((p) => p.id !== id));
      if (withStats) {
        const h = this.history();
        h.forEach((g) => { delete g.players[id]; });
        write(LS_H, h.filter((g) => Object.keys(g.players).length));
      }
    },
    history() { return read(LS_H, []); },
    upsertGame(sum) {
      if (!sum || !sum.id || !Object.keys(sum.players).length) return;
      const h = this.history().filter((g) => g.id !== sum.id);
      h.push(sum);
      h.sort((a, b) => a.date - b.date);
      while (!write(LS_H, h) && h.length > 1) h.shift(); // vol? oudste weggooien
      Object.keys(sum.players).forEach((id) => this.touch(id));
    },
    removeGame(id) { const h = this.history(); if (h.some((g) => g.id === id)) write(LS_H, h.filter((g) => g.id !== id)); },
    exportAll() { return JSON.stringify({ app: 'diy-darts', version: 1, exported: Date.now(), players: this.players(), history: this.history() }); },
    importAll(json) {
      const d = JSON.parse(json);
      if (!d || d.app !== 'diy-darts') throw new Error('Geen DIY Darts back-up');
      const pl = this.players();
      (d.players || []).forEach((p) => { if (!pl.some((x) => x.id === p.id)) pl.push(p); });
      this.savePlayers(pl);
      const h = this.history();
      (d.history || []).forEach((g) => { if (!h.some((x) => x.id === g.id)) h.push(g); });
      h.sort((a, b) => a.date - b.date);
      write(LS_H, h);
      return { players: (d.players || []).length, games: (d.history || []).length };
    },
  };
  root.Store = Store;
})(window);
