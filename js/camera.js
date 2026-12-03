// camera.js — camera-pagina: beeld ophalen, kalibreren, darts herkennen en doorsturen
(function () {
  'use strict';
  const G = window.Geom;
  const PW = 960;            // breedte waarop de detectie rekent
  const ROI_MM = 300;        // rondom het bord meenemen (flights steken uit)
  const PROC_MS = 80;        // ~12 keer per seconde analyseren
  const LS_CAL = 'diydarts.calib.v1';
  const LS_SET = 'diydarts.settings.v1';

  const $ = (id) => document.getElementById(id);
  const view = $('view'), vctx = view.getContext('2d');
  const video = document.createElement('video');
  video.setAttribute('playsinline', ''); video.muted = true;
  const proc = document.createElement('canvas'), pctx = proc.getContext('2d', { willReadFrequently: true });
  const dbg = document.createElement('canvas'), dctx = dbg.getContext('2d');

  let PH = 450, running = false, mode = 'idle';
  let calPts = [], Hn = null, Hi = null, detector = null;
  let drag = null, lastProc = 0, turn = [], tips = [], boardState = '', boardFull = false;
  let settings = Object.assign({ sens: 35, tipDir: 'auto', code: '', calN: 9, minSize: 1, zoom: 1, zx: 0.5, zy: 0.5, res: '1440' }, readJSON(LS_SET));
  const RES = { 1080: [1920, 1080], 1440: [2560, 1440], 2160: [3840, 2160] };
  // Uitsnede van het camerabeeld (digitale zoom). Alles (kalibratie, detectie) werkt binnen deze uitsnede.
  // Staat de telefoon rechtop (staand beeld)? Dan tonen we een vierkant stuk: even breed, minder hoog.
  // Een dartbord is rond, dus er valt niks nuttigs weg; met slepen (🔍 Zoom) kun je het omhoog/omlaag schuiven.
  function baseBox() {
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    return vw < vh ? { w: 1, h: vw / vh } : { w: 1, h: 1 };
  }
  function crop() {
    const z = Math.max(1, settings.zoom || 1), b = baseBox(), w = b.w / z, h = b.h / z;
    return { x: Math.min(1 - w, Math.max(0, settings.zx - w / 2)), y: Math.min(1 - h, Math.max(0, settings.zy - h / 2)), w, h };
  }
  function cropAspect() { const b = baseBox(); return (b.h * video.videoHeight) / (b.w * video.videoWidth); } // hoogte/breedte van het beeld
  if (settings.sens === 30 && !settings.v2) { settings.sens = 35; } settings.v2 = true;
  let calSet = G.calibSet(settings.calN), baseMinDart = 25;

  function readJSON(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }
  function saveSettings() { try { localStorage.setItem(LS_SET, JSON.stringify(settings)); } catch (e) { /* */ } }

  // ---------- verbinding ----------
  const client = new Net.Client(onBoardMsg, (st, txt) => {
    $('netDot').className = 'dot ' + st; $('netText').textContent = txt;
    if (st === 'ok') $('connectRow').style.display = 'none';
  });
  $('codeInput').value = settings.code || '';
  $('connectBtn').onclick = () => {
    settings.code = $('codeInput').value.trim().toUpperCase(); saveSettings();
    client.connect(settings.code);
  };
  if (settings.code) client.connect(settings.code);

  function onBoardMsg(m) {
    if (m.type === 'state') { boardState = m.text || ''; boardFull = !!m.full; if (detector) detector.extFull = boardFull; }
    if (m.type === 'reset') { if (detector && lastGray) { detector.reset(lastGray); turn = []; tips = []; renderTurn(); } }
  }

  // ---------- instellingen ----------
  $('sens').value = settings.sens; $('tipDir').value = settings.tipDir;
  const sensText = () => { $('sensVal').textContent = settings.sens + (settings.sens < 25 ? ' (gevoelig)' : settings.sens > 45 ? ' (ongevoelig)' : ''); };
  sensText();
  $('sens').oninput = (e) => { settings.sens = +e.target.value; sensText(); saveSettings(); if (detector) detector.opts.diffThresh = settings.sens; };
  $('minSize').value = settings.minSize;
  const sizeText = () => { $('minSizeVal').textContent = '×' + (+settings.minSize).toFixed(1) + (settings.minSize > 1.6 ? ' (pakt minder snel iets op)' : settings.minSize < 0.8 ? ' (pakt sneller iets op)' : ''); };
  sizeText();
  $('minSize').oninput = (e) => { settings.minSize = +e.target.value; sizeText(); saveSettings(); if (detector) detector.opts.minDartPx = Math.round(baseMinDart * settings.minSize); };
  $('calN').value = String(settings.calN);
  $('calN').onchange = () => { settings.calN = +$('calN').value; saveSettings(); startCalibration(); };
  $('tipDir').onchange = (e) => { settings.tipDir = e.target.value; saveSettings(); if (detector) detector.opts.tipDir = settings.tipDir; };

  // ---------- camera starten ----------
  $('startBtn').onclick = startCamera;
  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('Camera niet beschikbaar. Open deze pagina via https:// (bijv. je Vercel-link).'); return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: (RES[settings.res] || RES[1440])[0] }, height: { ideal: (RES[settings.res] || RES[1440])[1] } },
      });
      video.srcObject = stream;
      await video.play();
    } catch (e) { setStatus('Geen toegang tot de camera: ' + e.message); return; }
    await new Promise((r) => (video.videoWidth ? r() : video.addEventListener('loadedmetadata', r, { once: true })));
    PH = Math.round(PW * cropAspect());
    proc.width = PW; proc.height = PH; dbg.width = PW; dbg.height = PH;
    const dw = Math.min(1280, video.videoWidth);
    view.width = dw; view.height = Math.round(dw * cropAspect());
    running = true;
    $('startBtn').style.display = 'none';
    ['calibBtn', 'emptyBtn', 'takeoutBtn', 'zoomBtn'].forEach((id) => ($(id).disabled = false));
    $('resInfo').textContent = `Camera: ${video.videoWidth}×${video.videoHeight}`;
    keepAwake();
    const saved = readJSON(LS_CAL);
    const portrait = video.videoWidth < video.videoHeight;
    if (saved.pts && saved.pts.length >= 4 && Math.abs(saved.aspect - video.videoWidth / video.videoHeight) < 0.02 && (!portrait || (saved.crop && saved.crop.v === 2))) {
      calSet = G.calibSet(saved.n || 4); calPts = saved.pts;
      if (saved.crop) Object.assign(settings, saved.crop); applyCalibration(); setStatus('Kalibratie geladen. Bord leeg? Dan: Klaar om te gooien.');
    } else {
      startCalibration();
    }
    requestAnimationFrame(loop);
  }

  async function keepAwake() {
    try { if ('wakeLock' in navigator) { let wl = await navigator.wakeLock.request('screen');
      document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible') wl = await navigator.wakeLock.request('screen'); }); } } catch (e) { /* */ }
  }

  // ---------- kalibratie ----------
  $('calibBtn').onclick = startCalibration;
  $('calibRedo').onclick = startCalibration;
  $('calibBack').onclick = () => { if (!calPts.length) return; calPts.pop(); mode = 'calib-tap'; updateCalibBanner(); };
  $('calibCancel').onclick = () => {
    const saved = readJSON(LS_CAL);
    if (saved.pts) { calSet = G.calibSet(saved.n || 4); calPts = saved.pts; applyCalibration(); } else { mode = 'idle'; setStatus('Niet gekalibreerd'); }
    showCalibUI(false);
  };
  $('calibSave').onclick = () => {
    if (calPts.length !== calSet.length) return;
    try { localStorage.setItem(LS_CAL, JSON.stringify({ pts: calPts, n: calSet.length, aspect: video.videoWidth / video.videoHeight, crop: { zoom: settings.zoom, zx: settings.zx, zy: settings.zy, v: 2 } })); } catch (e) { /* */ }
    applyCalibration(); showCalibUI(false);
    setStatus('Opgeslagen! Zorg dat het bord leeg is… detectie start.');
  };

  function startCalibration() {
    calSet = G.calibSet(settings.calN); mode = 'calib-tap'; calPts = []; showCalibUI(true); updateCalibBanner();
    setStatus('Kalibreren');
  }
  function showCalibUI(on) {
    $('calibRow').style.display = on ? 'flex' : 'none';
    $('mainRow').style.display = on ? 'none' : 'flex';
    $('calibSave').disabled = calPts.length !== calSet.length;
    if (!on) $('banner').style.display = 'none';
  }
  function updateCalibBanner() {
    const b = $('banner'); b.style.display = 'block';
    if (mode === 'calib-tap') b.textContent = `Tik ${calPts.length + 1}/${calSet.length}: ${calSet[calPts.length].label}`;
    else b.textContent = 'Versleep de punten tot de groene lijnen op de draden liggen (sleep beweegt langzaam voor precisie). Dan opslaan.';
    $('calibSave').disabled = calPts.length !== calSet.length;
    $('calibBack').disabled = !calPts.length;
  }

  function computeH(pts) { const Hm = G.homographyLS(calSet.slice(0, pts.length).map((c) => c.b), pts); return { Hm, Hinv: G.invert(Hm) }; }

  function applyCalibration() {
    let r;
    try { r = computeH(calPts); } catch (e) { setStatus('Kalibratie ongeldig: ' + e.message); return; }
    Hn = r.Hm; Hi = r.Hinv;
    const mask = new Uint8Array(PW * PH);
    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
      const b = G.apply(Hi, (x + 0.5) / PW, (y + 0.5) / PH);
      if (b[0] * b[0] + b[1] * b[1] <= ROI_MM * ROI_MM) mask[y * PW + x] = 1;
    }
    // Schatting van bordgrootte in pixels om drempels te schalen
    const c = G.apply(Hn, 0, 0);
    let rad = 0; for (const b of [[0, 170], [170, 0], [0, -170], [-170, 0]]) { const p = G.apply(Hn, b[0], b[1]); rad += Math.hypot((p[0] - c[0]) * PW, (p[1] - c[1]) * PH); }
    rad /= 4;
    const scale = (rad * rad) / (170 * 170); // px² per mm²
    detector = new Detect.DartDetector(PW, PH, {
      diffThresh: settings.sens, tipDir: settings.tipDir,
      minDartPx: Math.round((baseMinDart = Math.max(15, Math.round(28 * scale))) * settings.minSize),
      minComp: Math.max(4, Math.round(6 * scale)),
      span: Math.round(rad * 0.6),
    });
    detector.setMask(mask);
    detector.extFull = boardFull;
    turn = []; tips = []; renderTurn();
    mode = 'play';
  }

  // ---------- aanraken ----------
  function normPos(e) {
    const r = view.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }
  view.addEventListener('pointerdown', (e) => {
    if (!running) return;
    const p = normPos(e);
    if (mode === 'zoom') { panDrag = { start: p, zx: settings.zx, zy: settings.zy }; view.setPointerCapture(e.pointerId); return; }
    if (mode === 'calib-tap') {
      calPts.push(p);
      if (calPts.length === calSet.length) mode = 'calib-adjust';
      updateCalibBanner(); return;
    }
    if (mode === 'calib-adjust') {
      const r = view.getBoundingClientRect();
      let best = -1, bd = 1e9;
      calPts.forEach((q, i) => { const d = Math.hypot((q[0] - p[0]) * r.width, (q[1] - p[1]) * r.height); if (d < bd) { bd = d; best = i; } });
      if (bd < 60) { drag = { i: best, start: p, orig: calPts[best].slice() }; view.setPointerCapture(e.pointerId); }
      return;
    }
    if (mode === 'play' && $('testMode').checked && Hi) {
      const b = G.apply(Hi, p[0], p[1]);
      registerDart([p[0] * PW, p[1] * PH], b, 1, true);
    }
  });
  view.addEventListener('pointermove', (e) => {
    if (panDrag) {
      const p = normPos(e), c = crop();
      settings.zx = Math.min(1 - c.w / 2, Math.max(c.w / 2, panDrag.zx - (p[0] - panDrag.start[0]) * c.w));
      settings.zy = Math.min(1 - c.h / 2, Math.max(c.h / 2, panDrag.zy - (p[1] - panDrag.start[1]) * c.h));
      return;
    }
    if (!drag) return;
    const p = normPos(e), f = 0.35;
    calPts[drag.i] = [drag.orig[0] + (p[0] - drag.start[0]) * f, drag.orig[1] + (p[1] - drag.start[1]) * f];
  });
  let panDrag = null;
  const endDrag = () => { drag = null; panDrag = null; };
  view.addEventListener('pointerup', endDrag); view.addEventListener('pointercancel', endDrag);

  // ---------- zoom ----------
  $('zoomBtn').onclick = () => {
    mode = 'zoom';
    $('zoomRow').style.display = 'flex'; $('mainRow').style.display = 'none';
    $('zoomSl').value = settings.zoom; $('zoomVal').textContent = '×' + (+settings.zoom).toFixed(1); $('resSel').value = settings.res;
    const b = $('banner'); b.style.display = 'block';
    b.textContent = 'Zoom in tot het bord (met een randje eromheen) het beeld vult. Sleep om te verschuiven.';
  };
  $('zoomSl').oninput = (e) => {
    settings.zoom = +e.target.value; $('zoomVal').textContent = '×' + settings.zoom.toFixed(1);
    const c = crop(); settings.zx = c.x + c.w / 2; settings.zy = c.y + c.h / 2;
  };
  $('resSel').onchange = () => { settings.res = $('resSel').value; saveSettings(); location.reload(); };
  $('zoomDone').onclick = () => {
    saveSettings();
    $('zoomRow').style.display = 'none'; $('mainRow').style.display = 'flex'; $('banner').style.display = 'none';
    startCalibration(); // andere uitsnede = opnieuw kalibreren
  };

  // ---------- knoppen ----------
  $('emptyBtn').onclick = () => {
    if (detector && lastGray) { detector.reset(lastGray); turn = []; tips = []; renderTurn(); setStatus('Nieuwe referentie: klaar om te gooien'); }
  };
  $('takeoutBtn').onclick = () => {
    if (detector && lastGray) detector.forceTakeout(lastGray);
    doTakeout();
  };

  // ---------- hoofdlus ----------
  let lastGray = null;
  function loop(t) {
    if (!running) return;
    if (t - lastProc >= PROC_MS) { lastProc = t; processFrame(); }
    draw();
    requestAnimationFrame(loop);
  }

  function processFrame() {
    if (video.readyState < 2) return;
    const c = crop(), vw = video.videoWidth, vh = video.videoHeight;
    pctx.drawImage(video, c.x * vw, c.y * vh, c.w * vw, c.h * vh, 0, 0, PW, PH);
    const d = pctx.getImageData(0, 0, PW, PH).data;
    const gray = new Uint8Array(PW * PH);
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    lastGray = gray;
    if (mode !== 'play' || !detector) return;
    const ev = detector.process(gray);
    if (!ev) return;
    if (ev.type === 'ready') setStatus('✅ Klaar — gooi maar!');
    else if (ev.type === 'obstructed') setStatus('🙋 Iemand voor het bord…');
    else if (ev.type === 'clear') setStatus('✅ Klaar — gooi maar!');
    else if (ev.type === 'removing') setStatus(ev.left ? `✋ Darts weghalen… (nog ${ev.left} in het bord)` : '✋ Darts weghalen…');
    else if (ev.type === 'changed') { setStatus('Beeld veranderd → nieuwe referentie. Darts deels weggehaald? Gebruik "Darts weggehaald".'); }
    else if (ev.type === 'takeout') doTakeout();
    else if (ev.type === 'dart') {
      const b = G.apply(Hi, ev.tip[0] / PW, ev.tip[1] / PH);
      registerDart(ev.tip, b, ev.conf, false);
    }
    if (ev.type === 'dart' || ev.type === 'noise' || ev.type === 'obstructed' || ev.type === 'changed' || ev.type === 'removing') {
      if (detector.lastBin) paintDebug(detector.lastBin);
    }
  }

  function registerDart(tipPx, b, conf, test) {
    const s = G.score(b[0], b[1]);
    turn.push(s.label); if (turn.length > 6) turn.shift();
    tips.push({ x: tipPx[0], y: tipPx[1], label: s.label }); if (tips.length > 3) tips.shift();
    client.send({ type: 'dart', seg: s.seg, mult: s.mult, value: s.value, label: s.label, x: b[0], y: b[1], conf, test: !!test });
    setStatus('🎯 ' + s.label + (s.value ? ' (' + s.value + ')' : ''));
    renderTurn();
    if (navigator.vibrate) navigator.vibrate(40);
  }

  function doTakeout() {
    turn = []; tips = []; renderTurn();
    client.send({ type: 'takeout' });
    setStatus('✋ Darts weggehaald — volgende speler');
  }

  function renderTurn() {
    $('events').innerHTML = turn.map((l) => `<span>${l}</span>`).join('');
  }
  function setStatus(t) { $('status').textContent = t; }

  // ---------- tekenen ----------
  function paintDebug(bin) {
    const img = dctx.createImageData(PW, PH);
    for (let i = 0; i < bin.length; i++) if (bin[i]) { img.data[i * 4] = 255; img.data[i * 4 + 3] = 200; }
    dctx.putImageData(img, 0, 0);
  }

  function draw() {
    const W = view.width, H = view.height;
    const cr = crop(), vw = video.videoWidth, vh = video.videoHeight;
    vctx.drawImage(video, cr.x * vw, cr.y * vh, cr.w * vw, cr.h * vh, 0, 0, W, H);
    if ($('debug').checked && mode === 'play') vctx.drawImage(dbg, 0, 0, W, H);

    let Hd = null;
    if (calPts.length === calSet.length) { try { Hd = computeH(calPts).Hm; } catch (e) { Hd = null; } }
    if (Hd && (mode !== 'play' || $('debug').checked || $('testMode').checked)) drawBoardOverlay(Hd, W, H);
    else if (Hd) drawBoardOverlay(Hd, W, H, true);

    if (mode.startsWith('calib')) {
      if (Hd && calSet.length > 4) calPts.forEach((p, i) => {
        // rode streep = waar dit punt volgens de rest van de punten hoort; lang = waarschijnlijk mis-getikt
        const q = G.apply(Hd, calSet[i].b[0], calSet[i].b[1]);
        vctx.beginPath(); vctx.moveTo(p[0] * W, p[1] * H); vctx.lineTo(q[0] * W, q[1] * H);
        vctx.strokeStyle = '#ff3b3b'; vctx.lineWidth = 3; vctx.stroke();
      });
      calPts.forEach((p, i) => {
        vctx.beginPath(); vctx.arc(p[0] * W, p[1] * H, 10, 0, Math.PI * 2);
        vctx.strokeStyle = '#f2c14e'; vctx.lineWidth = 3; vctx.stroke();
        vctx.fillStyle = '#f2c14e'; vctx.font = 'bold 18px system-ui'; vctx.fillText(String(i + 1), p[0] * W + 12, p[1] * H - 12);
      });
      if (drag) drawLoupe(calPts[drag.i], W, H);
    }
    // laatste darts
    tips.forEach((t) => {
      const x = (t.x / PW) * W, y = (t.y / PH) * H;
      vctx.beginPath(); vctx.arc(x, y, 7, 0, Math.PI * 2); vctx.fillStyle = '#f2c14e'; vctx.fill();
      vctx.strokeStyle = '#000'; vctx.lineWidth = 2; vctx.stroke();
      vctx.font = 'bold 20px system-ui'; vctx.lineWidth = 4; vctx.strokeText(t.label, x + 10, y - 8);
      vctx.fillStyle = '#fff'; vctx.fillText(t.label, x + 10, y - 8);
    });
    // spelstatus van het scorebord
    if (mode === 'play' && boardState) {
      vctx.fillStyle = 'rgba(0,0,0,0.6)'; vctx.fillRect(0, H - 40, W, 40);
      vctx.fillStyle = '#fff'; vctx.font = 'bold 20px system-ui'; vctx.fillText(boardState, 12, H - 13);
    }
  }

  function drawBoardOverlay(Hm, W, H, faint) {
    const map = (x, y) => { const p = G.apply(Hm, x, y); return [p[0] * W, p[1] * H]; };
    vctx.save();
    vctx.strokeStyle = faint ? 'rgba(61,220,132,0.35)' : 'rgba(61,220,132,0.95)';
    vctx.lineWidth = faint ? 1 : 1.5;
    const radii = [G.R.bullIn, G.R.bullOut, G.R.tripleIn, G.R.tripleOut, G.R.doubleIn, G.R.doubleOut];
    radii.forEach((r) => {
      vctx.beginPath();
      for (let k = 0; k <= 120; k++) { const a = (k / 120) * Math.PI * 2; const p = map(r * Math.cos(a), r * Math.sin(a)); k ? vctx.lineTo(p[0], p[1]) : vctx.moveTo(p[0], p[1]); }
      vctx.stroke();
    });
    for (let i = 0; i < 20; i++) {
      const a = ((G.segmentCenterDeg(i) + 9) * Math.PI) / 180;
      const p1 = map(G.R.bullOut * Math.cos(a), G.R.bullOut * Math.sin(a)), p2 = map(G.R.doubleOut * Math.cos(a), G.R.doubleOut * Math.sin(a));
      vctx.beginPath(); vctx.moveTo(p1[0], p1[1]); vctx.lineTo(p2[0], p2[1]); vctx.stroke();
    }
    if (!faint) {
      vctx.fillStyle = '#3ddc84'; vctx.font = 'bold 15px system-ui'; vctx.textAlign = 'center'; vctx.textBaseline = 'middle';
      G.SEGMENTS.forEach((s, i) => { const a = (G.segmentCenterDeg(i) * Math.PI) / 180; const p = map(190 * Math.cos(a), 190 * Math.sin(a)); vctx.fillText(String(s), p[0], p[1]); });
    }
    vctx.restore();
  }

  function drawLoupe(p, W, H) {
    const size = Math.round(Math.min(W, H) * 0.42), zoom = 4;
    const c = crop();
    const sx = (c.x + p[0] * c.w) * video.videoWidth, sy = (c.y + p[1] * c.h) * video.videoHeight;
    const srcW = (size / zoom) * ((video.videoWidth * c.w) / W), srcH = (size / zoom) * ((video.videoHeight * c.h) / H);
    const dx = p[0] < 0.5 ? W - size - 10 : 10, dy = p[1] < 0.5 ? H - size - 10 : 10;
    vctx.save();
    vctx.drawImage(video, sx - srcW / 2, sy - srcH / 2, srcW, srcH, dx, dy, size, size);
    vctx.strokeStyle = '#f2c14e'; vctx.lineWidth = 3; vctx.strokeRect(dx, dy, size, size);
    vctx.strokeStyle = '#ff3b3b'; vctx.lineWidth = 1.5;
    vctx.beginPath(); vctx.moveTo(dx + size / 2, dy); vctx.lineTo(dx + size / 2, dy + size);
    vctx.moveTo(dx, dy + size / 2); vctx.lineTo(dx + size, dy + size / 2); vctx.stroke();
    vctx.restore();
  }
})();
