// Værkstedet: en levende scene, hvor Claude og ChatGPT arbejder sammen.
// Alt, der sker, kommer fra Centralens data: hvad agenterne laver, hvilke opslag der er på båndet,
// hvad der venter på priess, og om de skriver sammen. Tegnes på canvas, kun når scenen er synlig.

let getState = () => null;
let cv = null; let ctx = null; let W = 0; let H = 0; let dpr = 1;
let t0 = performance.now(); let last = t0; let running = false;
const cards = []; const tiles = []; const parts = []; const confetti = [];
let cheerT = -9; let spawnT = 0; let titleIx = 0; let jumpT = -9; let phonePulse = 0; let flash = 0;

const RED = '#e60113'; const CL = '#e07a52'; const CL2 = '#b8512f'; const GP = '#10a37f';
const PLAT = { youtube_shorts: '#ff0033', tiktok: '#25f4ee', instagram_feed: '#d62976', instagram_reel: '#fa7e1e', instagram_story: '#962fbf', youtube_long: '#ff0033' };

export function mountWorkshop(fn) {
  getState = () => window.__wsDemo || fn();
  if (running) return;
  running = true;
  requestAnimationFrame(loop);
  document.addEventListener('pointerdown', (e) => {
    const c = e.target.closest?.('#ws-canvas');
    if (!c) return;
    const r = c.getBoundingClientRect();
    burst(e.clientX - r.left, e.clientY - r.top, 40, true);
    jumpT = now();
  });
}

const now = () => (performance.now() - t0) / 1000;
const ease = (x) => 1 - Math.pow(1 - x, 3);
const lerp = (a, b, k) => a + (b - a) * k;

function bind() {
  const c = document.getElementById('ws-canvas');
  if (c !== cv) { cv = c; ctx = c ? c.getContext('2d') : null; W = 0; }
  if (!cv) return false;
  const r = cv.getBoundingClientRect();
  if (r.bottom < 0 || r.top > innerHeight || r.width === 0) return false;
  const d = Math.min(2, devicePixelRatio || 1);
  if (Math.round(r.width) !== W || d !== dpr) {
    W = Math.round(r.width); H = Math.round(r.height); dpr = d;
    cv.width = W * dpr; cv.height = H * dpr;
  }
  return true;
}

function loop(ts) {
  requestAnimationFrame(loop);
  if (document.hidden || !bind()) { last = ts; return; }
  if (W < 520 && ts - last < 30) return; // 30 fps på telefon: sparer batteri
  const dt = Math.min(0.05, (ts - last) / 1000); last = ts;
  const st = getState() || {};
  const t = now();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const narrow = W < 520;
  const s = narrow ? Math.max(0.6, Math.min(0.8, W / 460)) : Math.max(0.62, Math.min(1, W / 720));
  const ground = H - (narrow ? 34 : 46) * s;
  const cx = W * (narrow ? 0.15 : 0.15); const gx = W * (narrow ? 0.66 : 0.64);
  const L = {
    s, ground, narrow, cx, gx, px: W * (narrow ? 0.9 : 0.9),
    beltA: narrow ? cx + 44 * s : Math.max(W * 0.27, cx + 82 * s), beltB: gx - (narrow ? 96 : 100) * s, beltY: ground - 62 * s,
  };
  update(st, L, t, dt);
  drawBg(L, t, st);
  drawBelt(L, t);
  drawMachine(L, t, st);
  drawClaude(L, t, st);
  drawGpt(L, t, st);
  drawPhone(L, t, st);
  drawCards(L);
  drawTiles(L);
  drawPlane(L, t, st);
  drawParts(dt);
  drawBubbles(L, t, st);
}

// ---------- logik ----------
function update(st, L, t, dt) {
  const busy = (st.gpt?.mode === 'edit' || st.gpt?.mode === 'upload' || st.claude?.mode === 'write');
  const every = busy ? 2.1 : (st.titles?.length ? 3.6 : 6);
  spawnT += dt;
  if (spawnT > every && cards.length < 6) {
    spawnT = 0;
    const list = st.titles?.length ? st.titles : [{ title: 'Ny idé', platform: 'youtube_shorts' }];
    const it = list[titleIx++ % list.length];
    cards.push({ x: L.beltA - 30 * L.s, y: L.beltY, title: it.title, plat: it.platform, born: t, phase: 'toss' });
  }
  const speed = 46 * L.s;
  for (const c of cards) {
    if (c.phase === 'toss') { const k = Math.min(1, (t - c.born) / 0.55); c.tk = k; if (k >= 1) c.phase = 'belt'; }
    else if (c.phase === 'belt') { c.x += speed * dt; if (c.x > L.gx - 58 * L.s) { c.phase = 'in'; c.inT = t; } }
  }
  for (let i = cards.length - 1; i >= 0; i--) {
    const c = cards[i];
    if (c.phase === 'in' && t - c.inT > 0.35) {
      cards.splice(i, 1); flash = 1;
      tiles.push({ born: t + 0.5, plat: c.plat });
    }
  }
  for (let i = tiles.length - 1; i >= 0; i--) {
    const v = tiles[i];
    if (t - v.born > 1.1) { tiles.splice(i, 1); phonePulse = 1; burst(L.px, L.ground - 92 * L.s, 24); cheerT = t; }
  }
  flash = Math.max(0, flash - dt * 2.5);
  phonePulse = Math.max(0, phonePulse - dt * 1.6);
}

function burst(x, y, n, colorful = false) {
  const cols = colorful ? [RED, '#fff', CL, GP, '#ffd166'] : [RED, '#fff', '#ffd166'];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2; const v = 60 + Math.random() * 180;
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 80, life: 1, c: cols[i % cols.length], r: 2 + Math.random() * 3, rot: Math.random() * 6, sq: colorful && i % 2 });
  }
}

// ---------- tegning ----------
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }

function drawBg(L, t, st) {
  const sleepy = st.claude?.mode === 'sleep' && st.gpt?.mode === 'sleep';
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, sleepy ? '#120709' : '#1c080b'); g.addColorStop(0.7, sleepy ? '#22090d' : '#3a0c12'); g.addColorStop(1, '#14060a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // spotlights
  for (const [x, c, a] of [[L.cx, '224,122,82', 0.28], [L.gx, '16,163,127', 0.22], [L.px, '230,1,19', 0.25 + phonePulse * 0.3]]) {
    const rg = ctx.createRadialGradient(x, L.ground - 40 * L.s, 0, x, L.ground - 40 * L.s, 170 * L.s);
    rg.addColorStop(0, `rgba(${c},${sleepy ? a * 0.4 : a})`); rg.addColorStop(1, `rgba(${c},0)`);
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
  }
  // scenelys, der fejer langsomt hen over scenen
  if (!sleepy) for (const [i, c] of [[0, '230,1,19'], [1, '255,200,170']]) {
    const sx = W * (0.3 + i * 0.4); const ang = Math.sin(t * 0.35 + i * 2) * 0.35;
    ctx.save(); ctx.translate(sx, -10); ctx.rotate(ang);
    const lg = ctx.createLinearGradient(0, 0, 0, L.ground); lg.addColorStop(0, `rgba(${c},.18)`); lg.addColorStop(1, `rgba(${c},0)`);
    ctx.fillStyle = lg; ctx.beginPath(); ctx.moveTo(-8, 0); ctx.lineTo(8, 0); ctx.lineTo(70 * L.s, L.ground); ctx.lineTo(-70 * L.s, L.ground); ctx.fill(); ctx.restore();
  }
  // gulv med perspektiv-gitter
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(0, L.ground, W, H - L.ground);
  ctx.strokeStyle = 'rgba(230,1,19,.22)'; ctx.lineWidth = 1;
  for (let i = -12; i <= 12; i++) { ctx.beginPath(); ctx.moveTo(W / 2 + i * 30 * L.s, L.ground); ctx.lineTo(W / 2 + i * 120 * L.s, H); ctx.stroke(); }
  const off = (t * 18) % 14;
  for (let y = L.ground + off * 0.4; y < H; y += 7 + (y - L.ground) * 0.35) { ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.globalAlpha = 1;
  // svævende støv
  for (let i = 0; i < 26; i++) {
    const x = (i * 97.3 + t * (6 + (i % 5) * 3)) % W; const y = (i * 53.7 + Math.sin(t * 0.6 + i) * 12) % (L.ground - 10);
    ctx.fillStyle = `rgba(255,${200 - (i % 3) * 40},${190 - (i % 3) * 50},${0.12 + (i % 4) * 0.05})`;
    ctx.beginPath(); ctx.arc(x, y, 1 + (i % 3) * 0.6, 0, 7); ctx.fill();
  }
  // OddBlink-skilt
  ctx.save(); ctx.font = `900 ${Math.round(13 * L.s)}px system-ui, sans-serif`; ctx.textAlign = 'center';
  ctx.fillStyle = `rgba(230,1,19,${0.55 + 0.2 * Math.sin(t * 2)})`; ctx.shadowColor = RED; ctx.shadowBlur = 12;
  if (L.narrow) { ctx.textAlign = 'right'; ctx.fillText('ODDBLINK', W - 12, 24); } else ctx.fillText('ODDBLINK · REDAKTIONEN', W / 2, 22 * L.s + 6); ctx.restore();
}

function drawBelt(L, t) {
  const { beltA: a, beltB: b, beltY: y, s } = L;
  ctx.fillStyle = '#0c0405'; rr(a - 8 * s, y + 2, b - a + 16 * s, 14 * s, 7 * s); ctx.fill();
  ctx.save(); rr(a - 8 * s, y + 2, b - a + 16 * s, 14 * s, 7 * s); ctx.clip();
  const o = (t * 46 * s) % (16 * s);
  ctx.fillStyle = 'rgba(230,1,19,.55)';
  for (let x = a - 16 * s + o; x < b + 10 * s; x += 16 * s) ctx.fillRect(x, y + 6, 6 * s, 3 * s);
  ctx.restore();
  for (const x of [a, (a + b) / 2, b]) {
    ctx.fillStyle = '#2a0f12'; ctx.fillRect(x - 3 * s, y + 16 * s, 6 * s, L.ground - y - 16 * s);
    ctx.save(); ctx.translate(x, y + 9 * s); ctx.rotate(t * 4); ctx.strokeStyle = '#5a2228'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 5 * s, 0, 7); ctx.moveTo(-5 * s, 0); ctx.lineTo(5 * s, 0); ctx.stroke(); ctx.restore();
  }
}

function drawCards(L) {
  const { s } = L;
  for (const c of cards) {
    let x = c.x; let y = c.y - 20 * s; let rot = 0; let sc = 1;
    if (c.phase === 'toss') { const k = ease(c.tk); x = lerp(L.cx + 30 * s, L.beltA, k); y = lerp(L.ground - 110 * s, c.y - 20 * s, k) - Math.sin(k * Math.PI) * 50 * s; rot = (1 - k) * -1.2; }
    if (c.phase === 'in') { const k = Math.min(1, (now() - c.inT) / 0.35); sc = 1 - k * 0.8; x += k * 20 * s; }
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(sc, sc);
    const w = 84 * s; const h = 30 * s;
    ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#fbf3ea'; rr(-w / 2, -h / 2, w, h, 6 * s); ctx.fill(); ctx.shadowColor = 'transparent';
    ctx.fillStyle = PLAT[c.plat] || RED; rr(-w / 2, -h / 2, 6 * s, h, [6 * s, 0, 0, 6 * s]); ctx.fill();
    ctx.fillStyle = '#1a0f10'; ctx.font = `700 ${Math.round(9.5 * s)}px system-ui, sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const words = String(c.title).split(' '); let l1 = ''; let l2 = '';
    for (const wd of words) { if (ctx.measureText(`${l1} ${wd}`).width < w - 16 * s && !l2) l1 = `${l1} ${wd}`.trim(); else l2 = `${l2} ${wd}`.trim(); }
    if (ctx.measureText(l2).width > w - 16 * s) { while (l2 && ctx.measureText(`${l2}…`).width > w - 16 * s) l2 = l2.slice(0, -1); l2 += '…'; }
    ctx.fillText(l1, -w / 2 + 10 * s, l2 ? -5 * s : 0); if (l2) ctx.fillText(l2, -w / 2 + 10 * s, 7 * s);
    ctx.restore();
  }
}

function drawMachine(L, t, st) {
  const { s } = L; const x = L.gx - 70 * s; const y = L.ground - 96 * s;
  const on = st.gpt?.mode !== 'sleep';
  ctx.save();
  ctx.fillStyle = '#20090c'; rr(x - 26 * s, y, 52 * s, 96 * s, 10 * s); ctx.fill();
  ctx.strokeStyle = on ? `rgba(16,163,127,${0.5 + flash * 0.5})` : '#3a1a1e'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = flash ? `rgba(255,255,255,${flash})` : '#0a0304'; rr(x - 18 * s, y + 46 * s, 36 * s, 16 * s, 4 * s); ctx.fill();
  for (const [dx, dy] of [[-10, -16], [12, -22]]) {
    ctx.save(); ctx.translate(x + dx * s, y + dy * s); ctx.rotate(on ? t * (st.gpt?.mode === 'edit' ? 5 : 1.2) : 0);
    ctx.fillStyle = '#2b2b2b'; ctx.beginPath(); ctx.arc(0, 0, 14 * s, 0, 7); ctx.fill();
    ctx.fillStyle = '#111'; for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; ctx.beginPath(); ctx.arc(Math.cos(a) * 7 * s, Math.sin(a) * 7 * s, 3 * s, 0, 7); ctx.fill(); }
    ctx.fillStyle = GP; ctx.beginPath(); ctx.arc(0, 0, 2.5 * s, 0, 7); ctx.fill(); ctx.restore();
  }
  ctx.strokeStyle = '#0d0d0d'; ctx.lineWidth = 3 * s; ctx.beginPath(); ctx.moveTo(x - 10 * s, y - 16 * s); ctx.lineTo(x + 12 * s, y - 22 * s); ctx.stroke();
  ctx.fillStyle = on ? (Math.sin(t * 6) > 0 ? RED : '#5a0a10') : '#3a1a1e'; ctx.beginPath(); ctx.arc(x + 14 * s, y + 12 * s, 3.5 * s, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.font = `800 ${Math.round(7.5 * s)}px system-ui`; ctx.textAlign = 'center'; ctx.fillText('VIDEO', x, y + 30 * s);
  ctx.restore();
}

function eyes(x, y, s, look, blink, col = '#fff', pupil = '#120708') {
  for (const dx of [-11, 11]) {
    ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(x + dx * s, y, 7 * s, 8.5 * s * blink, 0, 0, 7); ctx.fill();
    if (blink > 0.3) { ctx.fillStyle = pupil; ctx.beginPath(); ctx.arc(x + dx * s + look * 2.5 * s, y + 1 * s, 3.6 * s, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + dx * s + look * 2.5 * s + 1.4 * s, y - 1.2 * s, 1.2 * s, 0, 7); ctx.fill(); }
  }
}
const blinkAt = (t, off) => { const p = (t + off) % 3.7; return p < 0.12 ? Math.abs(p - 0.06) / 0.06 : 1; };
const jumpY = (t) => { const k = t - jumpT; const c = t - cheerT; return (k > 0 && k < 0.6 ? -Math.sin((k / 0.6) * Math.PI) * 26 : 0) + (c > 0 && c < 0.45 ? -Math.sin((c / 0.45) * Math.PI) * 10 : 0); };

function drawClaude(L, t, st) {
  const { s } = L; const mode = st.claude?.mode || 'sleep';
  const sleep = mode === 'sleep';
  const bob = sleep ? Math.sin(t * 1.4) * 1.5 : Math.sin(t * (mode === 'write' ? 9 : 3.2)) * (mode === 'write' ? 1.6 : 3);
  const sq = 1 + (sleep ? Math.sin(t * 1.4) * 0.03 : Math.sin(t * 3.2) * 0.03);
  const x = L.cx; const base = L.ground + jumpY(t);
  // skrivebord og skærm (på telefon: en flydende tablet i hånden)
  const dx = L.narrow ? x + 30 * s : x + 46 * s; const dy = L.narrow ? L.ground - 70 * s : L.ground - 52 * s;
  if (!L.narrow) {
  ctx.fillStyle = '#2a0f12'; rr(dx - 30 * s, dy, 60 * s, 8 * s, 3 * s); ctx.fill(); ctx.fillRect(dx - 24 * s, dy + 8 * s, 5 * s, 44 * s); ctx.fillRect(dx + 19 * s, dy + 8 * s, 5 * s, 44 * s);
  }
  if (!L.narrow) {
  ctx.save(); ctx.fillStyle = '#0d0506'; rr(dx - 24 * s, dy - 40 * s, 48 * s, 34 * s, 5 * s); ctx.fill();
  ctx.beginPath(); ctx.rect(dx - 20 * s, dy - 36 * s, 40 * s, 26 * s); ctx.clip();
  ctx.fillStyle = sleep ? '#1a0a0c' : '#2a0c10'; ctx.fillRect(dx - 20 * s, dy - 36 * s, 40 * s, 26 * s);
  if (!sleep) {
    const sc = (t * (mode === 'write' ? 14 : 5)) % 8;
    for (let i = 0; i < 6; i++) { ctx.fillStyle = i % 3 === 0 ? CL : 'rgba(255,255,255,.75)'; ctx.fillRect(dx - 17 * s, dy - 34 * s + (i * 5 - sc) * s, (12 + ((i * 7) % 20)) * s, 2 * s); }
  }
  ctx.restore();
  ctx.fillStyle = '#1a0a0c'; ctx.fillRect(dx - 3 * s, dy - 6 * s, 6 * s, 6 * s);
  }
  // krop
  ctx.save(); ctx.translate(x, base + bob); ctx.scale(1 / sq, sq);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(0, 0, 30 * s, 6 * s, 0, 0, 7); ctx.fill();
  const g = ctx.createLinearGradient(0, -80 * s, 0, 0); g.addColorStop(0, '#f39a72'); g.addColorStop(1, CL2);
  ctx.fillStyle = g; rr(-30 * s, -82 * s, 60 * s, 74 * s, 26 * s); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.18)'; rr(-20 * s, -76 * s, 22 * s, 12 * s, 6 * s); ctx.fill();
  // stjerne på brystet
  ctx.save(); ctx.translate(0, -28 * s); ctx.rotate(t * (sleep ? 0.2 : 1)); ctx.fillStyle = 'rgba(255,240,230,.9)';
  for (let i = 0; i < 8; i++) { ctx.rotate(Math.PI / 4); rr(-1.4 * s, 0, 2.8 * s, 8 * s, 1.4 * s); ctx.fill(); } ctx.restore();
  // ansigt
  if (sleep) { ctx.strokeStyle = '#3a140b'; ctx.lineWidth = 2.5 * s; for (const ex of [-11, 11]) { ctx.beginPath(); ctx.arc(ex * s, -58 * s, 5 * s, 0.1, Math.PI - 0.1); ctx.stroke(); } }
  else eyes(0, -58 * s, s, 1, blinkAt(t, 0), '#fff', '#2a0c06');
  ctx.strokeStyle = '#3a140b'; ctx.lineWidth = 2.2 * s; ctx.lineCap = 'round'; ctx.beginPath();
  if (sleep) ctx.arc(0, -44 * s, 3 * s, 0, 7); else ctx.arc(0, -46 * s, 6 * s, 0.2, Math.PI - 0.2); ctx.stroke();
  ctx.fillStyle = 'rgba(255,120,120,.45)'; for (const cx of [-20, 20]) { ctx.beginPath(); ctx.ellipse(cx * s, -48 * s, 4.5 * s, 2.6 * s, 0, 0, 7); ctx.fill(); }
  // arme
  ctx.strokeStyle = CL2; ctx.lineWidth = 7 * s; ctx.lineCap = 'round';
  const tap = mode === 'write' ? Math.sin(t * 22) * 5 : 0;
  ctx.beginPath(); ctx.moveTo(24 * s, -38 * s); ctx.lineTo(42 * s, (-44 + tap) * s); ctx.stroke();
  if (mode === 'research') {
    const a = Math.sin(t * 2) * 0.5;
    ctx.save(); ctx.translate(-26 * s, -40 * s); ctx.rotate(-1 + a); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -22 * s); ctx.stroke();
    ctx.strokeStyle = '#1a0a0c'; ctx.lineWidth = 3 * s; ctx.beginPath(); ctx.arc(0, -32 * s, 9 * s, 0, 7); ctx.stroke();
    ctx.fillStyle = 'rgba(180,230,255,.35)'; ctx.fill(); ctx.restore();
  } else if (mode === 'check') {
    ctx.beginPath(); ctx.moveTo(-24 * s, -38 * s); ctx.lineTo(-40 * s, -50 * s); ctx.stroke();
    ctx.fillStyle = '#fbf3ea'; rr(-58 * s, -78 * s, 24 * s, 30 * s, 3 * s); ctx.fill();
    for (let i = 0; i < 3; i++) { const on = ((t * 1.2) % 3) > i; ctx.strokeStyle = on ? '#1f9d55' : '#ccc'; ctx.lineWidth = 2 * s; ctx.beginPath(); ctx.moveTo(-54 * s, (-70 + i * 8) * s); ctx.lineTo(-51 * s, (-67 + i * 8) * s); ctx.lineTo(-46 * s, (-73 + i * 8) * s); ctx.stroke(); }
  } else { ctx.beginPath(); ctx.moveTo(-24 * s, -38 * s); ctx.lineTo(-38 * s, (-30 + (sleep ? 0 : Math.sin(t * 3) * 3)) * s); ctx.stroke(); }
  ctx.restore();
  if (sleep) zzz(x + 20 * s, base - 96 * s, t, s);
}

function drawGpt(L, t, st) {
  const { s } = L; const mode = st.gpt?.mode || 'sleep'; const sleep = mode === 'sleep';
  const x = L.gx; const base = L.ground + jumpY(t - 0.12);
  const bob = sleep ? Math.sin(t * 1.3 + 1) * 1.5 : Math.sin(t * 3 + 1) * 3;
  ctx.save(); ctx.translate(x, base + bob);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(0, -bob, 30 * s, 6 * s, 0, 0, 7); ctx.fill();
  // svævende krop med jetstråle
  if (!sleep) { const fl = 6 + Math.sin(t * 30) * 3; const g2 = ctx.createLinearGradient(0, -10 * s, 0, (fl + 4) * s); g2.addColorStop(0, 'rgba(16,163,127,.9)'); g2.addColorStop(1, 'rgba(16,163,127,0)');
    ctx.fillStyle = g2; ctx.beginPath(); ctx.moveTo(-9 * s, -12 * s); ctx.lineTo(9 * s, -12 * s); ctx.lineTo(0, fl * s); ctx.fill(); }
  ctx.save(); ctx.shadowColor = sleep ? 'transparent' : GP; ctx.shadowBlur = 14;
  const g = ctx.createLinearGradient(0, -86 * s, 0, -10 * s); g.addColorStop(0, '#3a3a3a'); g.addColorStop(1, '#121212');
  ctx.fillStyle = g; rr(-30 * s, -86 * s, 60 * s, 74 * s, 18 * s); ctx.fill(); ctx.restore();
  ctx.strokeStyle = sleep ? '#2a2a2a' : GP; ctx.lineWidth = 2; rr(-30 * s, -86 * s, 60 * s, 74 * s, 18 * s); ctx.stroke();
  // visir
  ctx.fillStyle = '#050505'; rr(-23 * s, -74 * s, 46 * s, 24 * s, 10 * s); ctx.fill();
  if (sleep) { ctx.fillStyle = '#0d4d3d'; ctx.fillRect(-14 * s, -62 * s, 8 * s, 2 * s); ctx.fillRect(6 * s, -62 * s, 8 * s, 2 * s); }
  else {
    const look = mode === 'edit' ? -2 : Math.sin(t * 0.9) * 3; const b = blinkAt(t, 1.7);
    ctx.fillStyle = GP; ctx.shadowColor = GP; ctx.shadowBlur = 8;
    for (const ex of [-10, 10]) { rr((ex - 5 + look) * s, (-66 + (1 - b) * 4) * s, 10 * s, 10 * s * b + 1, 4 * s); ctx.fill(); }
    ctx.shadowBlur = 0;
    const sx = ((t * 40) % 46) - 23; ctx.fillStyle = 'rgba(16,163,127,.25)'; ctx.fillRect(sx * s, -74 * s, 3 * s, 24 * s);
  }
  // knude-logo
  ctx.save(); ctx.translate(0, -30 * s); ctx.rotate(t * (sleep ? 0.1 : 0.8)); ctx.strokeStyle = sleep ? '#2f2f2f' : 'rgba(255,255,255,.85)'; ctx.lineWidth = 2 * s;
  for (let i = 0; i < 6; i++) { ctx.rotate(Math.PI / 3); ctx.beginPath(); ctx.ellipse(0, -4 * s, 3 * s, 6 * s, 0, 0, 7); ctx.stroke(); } ctx.restore();
  // arme
  ctx.strokeStyle = '#1c1c1c'; ctx.lineWidth = 7 * s; ctx.lineCap = 'round';
  if (mode === 'edit') {
    const a = t * 6; const hx = -46 * s + Math.cos(a) * 8 * s; const hy = -56 * s + Math.sin(a) * 8 * s;
    ctx.beginPath(); ctx.moveTo(-26 * s, -44 * s); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.fillStyle = GP; ctx.beginPath(); ctx.arc(hx, hy, 3.5 * s, 0, 7); ctx.fill();
  } else if (mode === 'wait') {
    ctx.beginPath(); ctx.moveTo(26 * s, -44 * s); ctx.lineTo(38 * s, -54 * s); ctx.stroke();
    ctx.fillStyle = '#fbf3ea'; rr(34 * s, -70 * s, 16 * s, 16 * s, [0, 0, 4 * s, 4 * s]); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2 * s;
    for (const o of [0, 6]) { ctx.beginPath(); ctx.moveTo((38 + o) * s, -74 * s); ctx.quadraticCurveTo((34 + o + Math.sin(t * 3 + o) * 4) * s, -82 * s, (38 + o) * s, -90 * s); ctx.stroke(); }
  } else if (mode === 'upload') {
    for (const sd of [-1, 1]) { ctx.beginPath(); ctx.moveTo(sd * 26 * s, -50 * s); ctx.lineTo(sd * 36 * s, -76 * s); ctx.stroke(); }
    for (let i = 0; i < 3; i++) { const k = ((t * 1.5 + i / 3) % 1); ctx.fillStyle = `rgba(16,163,127,${1 - k})`; ctx.beginPath(); ctx.moveTo(0, (-96 - k * 40) * s); ctx.lineTo(-6 * s, (-88 - k * 40) * s); ctx.lineTo(6 * s, (-88 - k * 40) * s); ctx.fill(); }
  } else {
    for (const sd of [-1, 1]) { ctx.beginPath(); ctx.moveTo(sd * 26 * s, -44 * s); ctx.lineTo(sd * 36 * s, -32 * s); ctx.stroke(); }
  }
  // antenne
  ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = 3 * s; ctx.beginPath(); ctx.moveTo(0, -86 * s); ctx.lineTo(0, -98 * s); ctx.stroke();
  ctx.fillStyle = sleep ? '#1f3a33' : (Math.sin(t * 5) > 0 ? GP : '#7dffd9'); ctx.beginPath(); ctx.arc(0, -101 * s, 4 * s, 0, 7); ctx.fill();
  ctx.restore();
  if (sleep) zzz(x + 22 * s, base - 100 * s, t, s);
}

function drawPhone(L, t, st) {
  const { s } = L; const x = L.px; const y = L.ground - 62 * s;
  const n = st.review || 0; const pul = 1 + phonePulse * 0.12 + (n ? Math.sin(t * 4) * 0.02 : 0);
  ctx.save(); ctx.translate(x, y + Math.sin(t * 1.6) * 3 * s); ctx.rotate(-0.08); ctx.scale(pul, pul);
  ctx.shadowColor = n ? RED : 'rgba(0,0,0,.5)'; ctx.shadowBlur = n ? 22 : 10;
  ctx.fillStyle = '#0b0b0b'; rr(-26 * s, -48 * s, 52 * s, 96 * s, 11 * s); ctx.fill(); ctx.shadowBlur = 0;
  const g = ctx.createLinearGradient(0, -44 * s, 0, 44 * s); g.addColorStop(0, '#ff2a3a'); g.addColorStop(1, '#8a0010');
  ctx.fillStyle = g; rr(-22 * s, -44 * s, 44 * s, 88 * s, 8 * s); ctx.fill();
  ctx.fillStyle = '#0b0b0b'; rr(-8 * s, -41 * s, 16 * s, 4 * s, 2 * s); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(26 * s)}px system-ui, sans-serif`; ctx.fillText(String(n), 0, -6 * s);
  ctx.font = `700 ${Math.round(7 * s)}px system-ui, sans-serif`; ctx.fillText('TIL DIG', 0, 14 * s);
  if (n) { ctx.fillStyle = '#fff'; rr(-19 * s, 22 * s, 38 * s, 12 * s, 6 * s); ctx.fill(); ctx.fillStyle = RED; ctx.font = `800 ${Math.round(6.5 * s)}px system-ui`; ctx.fillText('GODKEND', 0, 28.5 * s); }
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillText('priess', x, L.ground + 18 * s);
}

function drawTiles(L) {
  const { s } = L; const t = now();
  for (const v of tiles) {
    const k = (t - v.born) / 1.1; if (k < 0) continue;
    const e = ease(Math.min(1, k));
    const x0 = L.gx - 70 * s; const y0 = L.ground - 40 * s; const x1 = L.px; const y1 = L.ground - 70 * s;
    const x = lerp(x0, x1, e); const y = lerp(y0, y1, e) - Math.sin(e * Math.PI) * 70 * s;
    ctx.save(); ctx.translate(x, y); ctx.rotate(e * Math.PI * 2); const sc = 1 - e * 0.4; ctx.scale(sc, sc);
    ctx.shadowColor = RED; ctx.shadowBlur = 14; ctx.fillStyle = '#111'; rr(-14 * s, -18 * s, 28 * s, 36 * s, 6 * s); ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = PLAT[v.plat] || RED; ctx.beginPath(); ctx.moveTo(-5 * s, -8 * s); ctx.lineTo(8 * s, 0); ctx.lineTo(-5 * s, 8 * s); ctx.fill();
    ctx.restore();
    if (Math.random() < 0.5) parts.push({ x, y, vx: (Math.random() - 0.5) * 20, vy: (Math.random() - 0.5) * 20, life: 0.6, c: '#ffd166', r: 1.5 });
  }
}

function drawPlane(L, t, st) {
  if (!st.talk) return;
  const { s } = L; const k = (t % 4.5) / 3.2; if (k > 1) return;
  const fromC = st.talk.sender === 'claude';
  const x0 = fromC ? L.cx + 10 * s : L.gx; const x1 = fromC ? L.gx : L.cx + 10 * s;
  const e = ease(k); const x = lerp(x0, x1, e); const y = L.ground - 120 * s - Math.sin(e * Math.PI) * 50 * s;
  for (let i = 1; i < 8; i++) { const e2 = ease(Math.max(0, k - i * 0.025)); ctx.fillStyle = `rgba(255,255,255,${0.35 - i * 0.04})`; ctx.beginPath(); ctx.arc(lerp(x0, x1, e2), L.ground - 120 * s - Math.sin(e2 * Math.PI) * 50 * s, 1.6 * s, 0, 7); ctx.fill(); }
  ctx.save(); ctx.translate(x, y); ctx.scale(fromC ? 1 : -1, 1); ctx.rotate(Math.cos(e * Math.PI) * -0.35);
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(14 * s, 0); ctx.lineTo(-12 * s, -9 * s); ctx.lineTo(-6 * s, 0); ctx.lineTo(-12 * s, 8 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#d9cfcf'; ctx.beginPath(); ctx.moveTo(14 * s, 0); ctx.lineTo(-6 * s, 0); ctx.lineTo(-10 * s, 5 * s); ctx.fill();
  ctx.restore();
}

function zzz(x, y, t, s) {
  ctx.save(); ctx.fillStyle = '#e9d7d3'; ctx.font = `900 ${Math.round(12 * s)}px system-ui`;
  for (let i = 0; i < 3; i++) { const k = ((t * 0.5 + i / 3) % 1); ctx.globalAlpha = Math.sin(k * Math.PI); ctx.fillText('z', x + k * 18 * s + i * 2, y - k * 30 * s); }
  ctx.restore();
}

function drawParts(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.life -= dt * 1.1; if (p.life <= 0) { parts.splice(i, 1); continue; }
    p.vy += 260 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot = (p.rot || 0) + dt * 8;
    ctx.globalAlpha = Math.min(1, p.life * 1.5); ctx.fillStyle = p.c;
    if (p.sq) { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillRect(-p.r, -p.r * 0.5, p.r * 2, p.r); ctx.restore(); }
    else { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
}

function bubble(x, y, text, s, col, maxW = 150) {
  ctx.font = '700 11px system-ui, sans-serif';
  let tx = text; while (tx.length > 4 && ctx.measureText(tx).width > maxW) tx = `${tx.slice(0, -2)}…`;
  const w = ctx.measureText(tx).width + 24; const h = 22;
  const bx = Math.max(4, Math.min(W - w - 4, x - w / 2));
  ctx.fillStyle = 'rgba(255,255,255,.95)'; rr(bx, y - h, w, h, h / 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x - 5, y - 1); ctx.lineTo(x + 5, y - 1); ctx.lineTo(x, y + 6); ctx.fill();
  ctx.fillStyle = col; ctx.beginPath(); ctx.arc(bx + 10, y - h / 2, 3.2, 0, 7); ctx.fill();
  ctx.fillStyle = '#1a0f10'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(tx, bx + 17, y - h / 2 + 0.5);
}

function drawBubbles(L, t, st) {
  const { s } = L;
  const mw = L.narrow ? W * 0.44 : 170;
  if (st.claude) bubble(L.cx, L.ground - (L.narrow ? 96 : 116) * s + Math.sin(t * 2) * 2, st.claude.text, s, CL, mw);
  if (st.gpt) bubble(L.gx, L.ground - (L.narrow ? 142 : 124) * s + Math.sin(t * 2 + 1) * 2, st.gpt.text, s, GP, mw);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillText('Claude', L.cx, L.ground + 18 * s); ctx.fillText('ChatGPT', L.gx, L.ground + 18 * s);
  if (!L.narrow) ctx.fillText(`${st.drafts ?? 0} kladder · ${st.queue ?? 0} i produktion`, (L.beltA + L.beltB) / 2, L.ground + 18 * s);
  else chip(`${st.drafts ?? 0} kladder · ${st.queue ?? 0} i produktion`, 10, 10);
}

function chip(text, x, y) {
  ctx.font = '700 11px system-ui, sans-serif'; const w = ctx.measureText(text).width + 16;
  ctx.fillStyle = 'rgba(255,255,255,.1)'; rr(x, y, w, 20, 10); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + 8, y + 10.5);
}
