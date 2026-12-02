// net.js — verbinding telefoon <-> tablet via WebRTC (PeerJS), plus BroadcastChannel voor 2 tabbladen op hetzelfde apparaat
(function (root) {
  'use strict';
  const PREFIX = 'diydarts-fm-v1-';
  const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

  function makeCode() {
    let c = '';
    for (let i = 0; i < 4; i++) c += LETTERS[Math.floor(Math.random() * LETTERS.length)];
    return c;
  }

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  // Scorebord: wacht op verbindingen
  class Host {
    constructor(code, onMsg, onStatus) {
      this.code = code; this.onMsg = onMsg; this.onStatus = onStatus;
      this.conns = []; this.seen = new Set();
      this.bc = 'BroadcastChannel' in root ? new BroadcastChannel('diydarts') : null;
      if (this.bc) this.bc.onmessage = (e) => this._recv(e.data);
      this._start();
    }
    _start() {
      if (!root.Peer) { this.onStatus('err', 'PeerJS niet geladen (geen internet?)'); return; }
      this.peer = new root.Peer(PREFIX + this.code);
      this.peer.on('open', () => this.onStatus('wait', 'Wacht op camera… code ' + this.code));
      this.peer.on('connection', (conn) => {
        conn.on('open', () => { this.conns.push(conn); this.onStatus('ok', 'Camera verbonden'); });
        conn.on('data', (d) => this._recv(d));
        conn.on('close', () => {
          this.conns = this.conns.filter((c) => c !== conn);
          this.onStatus(this.conns.length ? 'ok' : 'wait', this.conns.length ? 'Camera verbonden' : 'Camera weg… code ' + this.code);
        });
      });
      this.peer.on('disconnected', () => { try { this.peer.reconnect(); } catch (e) { /* */ } });
      this.peer.on('error', (e) => {
        if (e.type === 'unavailable-id') { this.onStatus('err', 'Code al in gebruik, kies een nieuwe'); return; }
        this.onStatus('err', 'Verbindingsfout: ' + e.type);
      });
    }
    _recv(d) {
      if (!d || typeof d !== 'object') return;
      if (d.id) { if (this.seen.has(d.id)) return; this.seen.add(d.id); }
      this.onMsg(d);
    }
    send(obj) {
      const m = Object.assign({ id: uid() }, obj);
      this.conns.forEach((c) => { try { c.send(m); } catch (e) { /* */ } });
      if (this.bc) this.bc.postMessage(m);
    }
    destroy() { try { this.peer && this.peer.destroy(); } catch (e) { /* */ } }
  }

  // Camera: verbindt met het scorebord
  class Client {
    constructor(onMsg, onStatus) {
      this.onMsg = onMsg; this.onStatus = onStatus; this.conn = null; this.code = null; this.seen = new Set();
      this.bc = 'BroadcastChannel' in root ? new BroadcastChannel('diydarts') : null;
      if (this.bc) this.bc.onmessage = (e) => this._recv(e.data);
    }
    connect(code) {
      this.code = (code || '').trim().toUpperCase();
      if (!this.code) return;
      if (!root.Peer) { this.onStatus('err', 'PeerJS niet geladen (geen internet?)'); return; }
      clearTimeout(this.retry);
      if (!this.peer || this.peer.destroyed) {
        this.peer = new root.Peer();
        this.peer.on('open', () => this._dial());
        this.peer.on('disconnected', () => { try { this.peer.reconnect(); } catch (e) { /* */ } });
        this.peer.on('error', (e) => {
          this.onStatus('err', e.type === 'peer-unavailable' ? 'Scorebord ' + this.code + ' niet gevonden' : 'Fout: ' + e.type);
          this._later();
        });
      } else if (this.peer.open) this._dial();
    }
    _dial() {
      this.onStatus('wait', 'Verbinden met ' + this.code + '…');
      try { this.conn && this.conn.close(); } catch (e) { /* */ }
      const conn = this.peer.connect(PREFIX + this.code, { reliable: true });
      this.conn = conn;
      conn.on('open', () => this.onStatus('ok', 'Verbonden met scorebord ' + this.code));
      conn.on('data', (d) => this._recv(d));
      conn.on('close', () => { if (this.conn === conn) { this.onStatus('err', 'Verbinding verbroken'); this._later(); } });
    }
    _later() { clearTimeout(this.retry); this.retry = setTimeout(() => this.connect(this.code), 3000); }
    _recv(d) {
      if (!d || typeof d !== 'object') return;
      if (d.id) { if (this.seen.has(d.id)) return; this.seen.add(d.id); }
      this.onMsg(d);
    }
    send(obj) {
      const m = Object.assign({ id: uid() }, obj);
      if (this.conn && this.conn.open) { try { this.conn.send(m); } catch (e) { /* */ } }
      if (this.bc) this.bc.postMessage(m);
    }
  }

  root.Net = { Host, Client, makeCode };
})(window);
