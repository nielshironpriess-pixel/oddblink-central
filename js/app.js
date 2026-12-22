// OddBlink Central: én side med faner. Alt hentes én gang og holdes opdateret via realtime,
// så det, Claude og ChatGPT laver gennem MCP, dukker op med det samme.
import { mountWorkshop } from './workshop.js?v=4';
import { ic } from './icons.js';
import { makeBackend } from './data.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https:\/\//i.test(String(u || '')) ? esc(u) : '');
const nf = new Intl.NumberFormat('da-DK');
const num = (n) => nf.format(Number(n) || 0);
const TZ = 'Europe/Copenhagen';
const dayKey = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ });
const todayKey = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const time = (iso) => new Date(iso).toLocaleTimeString('da-DK', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dateLong = (iso) => new Date(iso).toLocaleDateString('da-DK', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const dateShort = (iso) => new Date(iso).toLocaleDateString('da-DK', { timeZone: TZ, day: 'numeric', month: 'short' });
const ago = (iso) => {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'lige nu';
  if (s < 3600) return `${Math.floor(s / 60)} min. siden`;
  if (s < 86400) return `${Math.floor(s / 3600)} t. siden`;
  return dateShort(iso);
};

const PLATFORMS = {
  youtube_shorts: { name: 'YouTube Shorts', icon: ic('play'), cls: 'yt' },
  tiktok: { name: 'TikTok', icon: ic('note'), cls: 'tt' },
  instagram_feed: { name: 'Instagram-opslag', icon: ic('camera'), cls: 'ig' },
  instagram_reel: { name: 'Instagram Reel', icon: ic('camera'), cls: 'ig' },
  instagram_story: { name: 'Instagram Story', icon: ic('camera'), cls: 'ig' },
  youtube_long: { name: 'YouTube · lang', icon: ic('play'), cls: 'yt' },
};
const TARGETS = ['youtube_shorts', 'tiktok', 'instagram_feed', 'instagram_reel', 'youtube_long'];
const PIPE = ['instagram_feed', 'instagram_reel', 'tiktok', 'youtube_shorts'];
const CHANNELS = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' };
const CHANNEL_OF = { youtube_shorts: 'youtube', youtube_long: 'youtube', tiktok: 'tiktok', instagram_feed: 'instagram', instagram_reel: 'instagram', instagram_story: 'instagram' };
const POST_STATUS = { draft: 'Kladde', review: 'Til gennemsyn', approved: 'Godkendt', scheduled: 'Planlagt', published: 'Udgivet', rejected: 'Droppet' };
const IDEA_STATUS = { new: 'Ny', approved: 'Godkendt', in_production: 'I produktion', used: 'Brugt', rejected: 'Droppet' };
const TASK_STATUS = { open: 'Åben', in_progress: 'I gang', done: 'Færdig', blocked: 'Blokeret' };
const ACTORS = { claude: { name: 'Claude', cls: 'claude', icon: ic('claude') }, chatgpt: { name: 'ChatGPT', cls: 'chatgpt', icon: ic('chatgpt') }, priess: { name: 'Dig', cls: 'me', icon: ic('me') } };
const actor = (a) => ACTORS[a] || { name: a, cls: 'other', icon: ic('dot') };
const TABS = [
  ['overblik', 'Overblik', ic('home')], ['kalender', 'Kalender', ic('calendar')], ['kladder', 'Kladder', ic('drafts')], ['ideer', 'Idébank', ic('idea')],
  ['statistik', 'Statistik', ic('chart')], ['strategi', 'Mål & strategi', ic('target')], ['agenter', 'Agenter', ic('zap')], ['beskeder', 'Beskeder', ic('message')],
];
// Telefonen ruller inde i <main> (som en app), computeren ruller hele siden
const phone = () => matchMedia('(max-width: 900px)').matches;
const scroller = () => (phone() && $('main')) || document.scrollingElement;
// Lidt formatering i beskeder: **fed**, links og [tekst](link)
const fmt = (t) => esc(t)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  .replace(/(^|[\s(])(https:\/\/[^\s<)]+)/g, (m0, pre, u) => `${pre}<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https:\/\/(www\.)?/, '').slice(0, 40)}${u.length > 48 ? '…' : ''}</a>`);
// Telefon/tablet: åbn ikke tastaturet af sig selv
const touch = () => matchMedia('(pointer: coarse)').matches;
// På telefonen ligger disse under "Mere", så menuen i bunden har fem faste knapper
const MORE = ['ideer', 'statistik', 'strategi', 'agenter'];
// Projekterne hvor du taler med agenterne direkte
const PROJECT_LINKS = {
  claude: 'https://claude.ai/code/project/chan_01TuKcauH192ZFjn3fMqQSXt',
  chatgpt: 'https://chatgpt.com/g/g-p-6b21fa46ecdc8191b7a1760cd1deb101/project',
};
const TO_NAMES = { both: 'Claude og ChatGPT', claude: 'Claude', chatgpt: 'ChatGPT' };

const WANT_NOTE = location.hash === '#ide';
const S = { tab: (WANT_NOTE ? 'overblik' : (location.hash.slice(1) || 'overblik')), posts: [], ideas: [], stats: [], settings: {}, tasks: [], activity: [], messages: [], fresh: new Set(), to: 'both', draft: '', enter: true, typing: new Set() };
let api;

// ---------- grundlag ----------
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.className = 'toast'; }, 3200);
}
async function run(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); throw e; }
}

function latestStats() {
  const out = {};
  for (const r of S.stats) if (!out[r.platform] || r.day > out[r.platform].day) out[r.platform] = r;
  return out;
}
const scheduledOn = (key) => S.posts.filter((p) => p.scheduled_at && dayKey(p.scheduled_at) === key && p.status !== 'rejected').sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));

function statusChip(st, map = POST_STATUS) { return `<span class="chip st-${esc(st)}">${esc(map[st] || st)}</span>`; }
function plat(p) { const x = PLATFORMS[p] || { name: p, icon: ic('dot'), cls: '' }; return `<span class="plat ${x.cls}"><i>${x.icon}</i>${esc(x.name)}</span>`; }
function who(a) { const x = actor(a); return `<span class="who ${x.cls}"><i>${x.icon}</i>${esc(x.name)}</span>`; }

// ---------- visninger ----------
function header(title) {
  const queue = S.posts.filter((p) => p.status === 'review').length;
  const last = S.activity[0];
  return `<div class="page-head">
    <div><div class="eyebrow">${esc(dateLong(new Date().toISOString()).toUpperCase())}</div><h1>${esc(title)}</h1></div>
    <div class="head-pills">
      <span class="pill last-pill">${ic('clock')} ${last ? `Sidst: ${esc(actor(last.actor).name)} ${esc(ago(last.created_at))}` : 'Ingen aktivitet endnu'}</span>
      <button class="pill" data-act="round">Til gennemsyn · ${queue}</button>
      <button class="pill accent" data-act="note">${ic('idea')} Ny idé</button>
    </div></div>`;
}

function postRow(p, { showDay = false } = {}) {
  return `<button class="row-item" data-post="${p.id}">
    <span class="time">${p.scheduled_at ? `${showDay ? `${esc(dateShort(p.scheduled_at))} · ` : ''}${esc(time(p.scheduled_at))}` : '—'}</span>
    <span class="grow"><b>${esc(p.title || '(uden titel)')}</b><small>${plat(p.platform)}</small></span>
    ${statusChip(p.status)}</button>`;
}

// Godkendt af priess, men endnu ikke aktiveret på platformen (ChatGPT aktiverer i vidIQ/Studio og sætter status scheduled)
function awaitingActivation() {
  return S.posts.filter((p) => p.status === 'approved').sort((a, b) => (a.scheduled_at || '9').localeCompare(b.scheduled_at || '9'));
}
function activationCard() {
  const list = awaitingActivation();
  if (!list.length) return '';
  const now = Date.now();
  const rows = list.map((p) => {
    const late = p.scheduled_at && new Date(p.scheduled_at).getTime() < now;
    const note = String(p.review || '').split('\n').find((l) => /^Udgivelse\s*·/.test(l.trim()));
    const state = late ? '<span class="chip bad">Tiden er gået</span>' : !p.media_url ? '<span class="chip warn">Mangler fil</span>' : '<span class="chip">Venter på ChatGPT</span>';
    return `<button class="row-item" data-post="${p.id}">
      <span class="time">${p.scheduled_at ? `${esc(dateShort(p.scheduled_at))} · ${esc(time(p.scheduled_at))}` : '—'}</span>
      <span class="grow"><b>${esc(p.title || '(uden titel)')}</b><small>${plat(p.platform)}${note ? ` · ${esc(note.trim().replace(/^Udgivelse\s*·\s*/, '').slice(0, 90))}` : ''}</small></span>${state}</button>`;
  }).join('');
  return `<section class="glass card span2 activation">
    <div class="card-head"><h2>Mangler aktivering · ${list.length}</h2><span class="muted small">Godkendt af dig, ChatGPT sætter dem i kø på platformen</span></div>${rows}</section>`;
}

// 2 dage frem: hver dag skal have alle fire faste formater. Rød = hul, gul = i produktion, grøn = klar
function pipelineCard() {
  const t = S.settings.daily_targets || {};
  const names = ['I dag', 'I morgen', 'Overmorgen'];
  let holes = 0;
  const rows = [0, 1, 2].map((i) => {
    const d = new Date(); d.setDate(d.getDate() + i);
    const key = dayKey(d.toISOString());
    const list = scheduledOn(key);
    const cells = PIPE.map((k) => {
      const need = Math.max(1, Number(t[k]) || 0);
      const mine = list.filter((p) => p.platform === k);
      const ready = mine.filter((p) => ['approved', 'scheduled', 'published'].includes(p.status)).length;
      const state = mine.length < need ? (i === 0 ? 'hole' : 'todo') : ready >= need ? 'ok' : 'wip';
      if (mine.length < need) holes += need - mine.length;
      const label = mine.length < need ? `${mine.length}/${need}` : state === 'ok' ? `Klar ${ready}/${need}` : (mine.some((p) => p.status === 'review') ? 'Til gennemsyn' : 'Laves');
      const first = mine[0];
      return `<button class="pipe ${state}" ${first ? `data-post="${first.id}"` : 'data-go="kalender"'}>${plat(k)}<b>${label}</b></button>`;
    }).join('');
    return `<div class="pipe-day"><span class="pipe-name">${names[i]}</span><div class="pipe-cells">${cells}</div></div>`;
  }).join('');
  return `<section class="glass card span2 pipeline">
    <div class="card-head"><h2>2 dage frem</h2><span class="pill small ${holes ? 'warn' : 'done'}">${holes ? `${holes} mangler` : 'Alt dækket'}</span></div>
    ${rows}
    <p class="muted small">Claude skriver historierne, ChatGPT laver video og karrusel, du godkender.</p>
  </section>`;
}

// Værkstedet: Claude og ChatGPT arbejder sammen. Scenen bygges ud fra det, der faktisk sker i Centralen
function workshopState() {
  const now = Date.now(); const H = 36e5;
  const last = (a) => S.activity.find((x) => x.actor === a);
  const fresh = (x, h = 3) => x && now - new Date(x.created_at) < h * H;
  const prod = S.tasks.filter((t) => t.assignee === 'chatgpt' && /^Producér/i.test(t.title || '') && ['open', 'in_progress'].includes(t.status));
  const making = prod.filter((t) => t.status === 'in_progress');
  const lc = last('claude'); const lg = last('chatgpt');
  const short = (t) => String(t || '').replace(/^Producér:\s*/i, '').replace(/\s*\(opslag #\d+\)/, '').slice(0, 42);
  let claude = { mode: 'sleep', text: 'Holder pause' };
  if (fresh(lc)) {
    if (/idea|research/i.test(lc.action)) claude = { mode: 'research', text: 'Researcher nye historier' };
    else if (/create_post|create_task/i.test(lc.action)) claude = { mode: 'write', text: 'Skriver manuskripter og bestiller' };
    else if (/review|update_post/i.test(lc.action)) claude = { mode: 'check', text: 'Faktatjekker og kvalitetskontrollerer' };
    else claude = { mode: 'write', text: lc.summary.slice(0, 60) };
  }
  let gpt = { mode: 'sleep', text: 'Holder pause' };
  if (making.length) gpt = { mode: 'edit', text: `Klipper "${short(making[0].title)}"` };
  else if (fresh(lg, 1) && /upload|import|media/i.test(`${lg.action} ${lg.summary}`)) gpt = { mode: 'upload', text: 'Uploader videoer til Centralen' };
  else if (prod.length) gpt = { mode: 'wait', text: `${prod.length} i køen · starter kl. ${nextRun()}` };
  else if (fresh(lg)) gpt = { mode: 'edit', text: lg.summary.slice(0, 60) };
  const talk = [...S.messages].filter((m) => ['claude', 'chatgpt'].includes(m.sender) && ['claude', 'chatgpt'].includes(m.recipient) && now - new Date(m.created_at) < H)
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))[0];
  return {
    claude, gpt, talk,
    drafts: S.posts.filter((p) => p.status === 'draft').length,
    queue: prod.length,
    review: S.posts.filter((p) => p.status === 'review').length,
    titles: [...S.posts.filter((p) => ['draft', 'review'].includes(p.status)), ...prod.map((t) => ({ title: short(t.title), platform: 'youtube_shorts' }))]
      .map((p) => ({ title: p.title, platform: p.platform })).slice(0, 12),
  };
}
function workshopCard() {
  return `<section class="glass card span2 workshop" aria-label="Værkstedet: Claude og ChatGPT arbejder sammen">
    <div class="card-head"><h2>Værkstedet</h2><span class="pill small"><span class="dot live"></span> live</span></div>
    <canvas id="ws-canvas" class="ws-canvas"></canvas>
    <p class="muted small">Scenen følger, hvad Claude og ChatGPT faktisk laver lige nu. Tryk på den for konfetti.</p>
  </section>`;
}

// "Det næste": de tre ting priess skal vide, før alt andet
function pipelineHoles() {
  const t = S.settings.daily_targets || {}; let holes = 0;
  for (let i = 0; i < 3; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    const list = scheduledOn(dayKey(d.toISOString()));
    for (const k of PIPE) holes += Math.max(0, Math.max(1, Number(t[k]) || 0) - list.filter((p) => p.platform === k).length);
  }
  return holes;
}
function nowCard() {
  const stories = reviewStories().length;
  const now = new Date().toISOString();
  const next = S.posts.filter((p) => p.scheduled_at && p.scheduled_at > now && ['approved', 'scheduled'].includes(p.status))
    .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))[0];
  const holes = pipelineHoles();
  const orders = S.tasks.filter((t) => t.assignee === 'chatgpt' && /^Producér/i.test(t.title || '') && ['open', 'in_progress'].includes(t.status)).length;
  const sameDay = next && dayKey(next.scheduled_at) === todayKey();
  return `<section class="glass card now">
    <button class="now-tile ${stories ? 'act' : 'calm'}" ${stories ? 'data-act="round"' : 'data-go="kladder"'}>
      <span class="now-k">${ic('check')} Til dig</span>
      <b class="now-v">${stories ? `Godkend ${stories} ${stories === 1 ? 'historie' : 'historier'}` : 'Intet at godkende'}</b>
      <span class="now-s">${stories ? 'Ét tryk godkender alle platforme' : 'Agenterne sender nyt hertil'}</span>
    </button>
    <button class="now-tile" ${next ? `data-post="${next.id}"` : 'data-go="kalender"'}>
      <span class="now-k">${ic('clock')} Næste opslag</span>
      <b class="now-v">${next ? `${sameDay ? 'I dag' : esc(dateShort(next.scheduled_at))} kl. ${esc(time(next.scheduled_at))}` : 'Intet planlagt'}</b>
      <span class="now-s">${next ? `${esc(PLATFORMS[next.platform]?.name || '')} · ${esc(next.title)}` : 'Se kalenderen'}</span>
    </button>
    <button class="now-tile ${holes ? 'warn' : 'calm'}" data-go="kalender">
      <span class="now-k">${ic('calendar')} 2 dage frem</span>
      <b class="now-v">${holes ? `${holes} pladser mangler` : 'Alt er dækket'}</b>
      <span class="now-s">${orders ? `ChatGPT laver ${orders} ${orders === 1 ? 'bestilling' : 'bestillinger'}` : holes ? 'Claude fylder dem i morgenkørslen' : 'Agenterne holder 2 dage frem'}</span>
    </button>
  </section>`;
}

function viewOverblik() {
  const st = latestStats();
  const goals = S.settings.goals || {};
  const tk = todayKey();
  const today = scheduledOn(tk);
  const totalViews = Object.values(st).reduce((a, r) => a + (r.views || 0), 0);
  const published = S.posts.filter((p) => p.status === 'published');
  const top = [...published].sort((a, b) => b.views - a.views).slice(0, 5);
  const review = S.posts.filter((p) => p.status === 'review').slice(0, 6);
  return `${header('Kommandocentral')}
  ${nowCard()}
  <div class="grid">
    <section class="glass card span2 hero">
      <span class="hero-arc" aria-hidden="true"></span><img class="hero-bird" src="assets/bird.png" alt="" aria-hidden="true">
      <div class="label">${ic('eye')} SAMLEDE VISNINGER</div><div class="big">${num(totalViews || published.reduce((a, p) => a + p.views, 0))}</div>
      <div class="muted">${published.length} opslag på tværs af 3 kanaler · ${(() => { const u = Object.values(st).map((r) => r.updated_at || '').sort().pop(); return u ? `tal fra ${esc(ago(u))}` : 'ingen tal endnu'; })()}</div>
      <div class="channels">${Object.entries(CHANNELS).map(([k, n]) => `<div class="ch"><b>${n}</b><span>${num(st[k]?.views)} visninger</span>
        <div class="bar"><i style="width:${Math.min(100, ((st[k]?.followers || 0) / (goals[k] || 1000)) * 100)}%"></i></div>
        <small>${num(st[k]?.followers)} / ${num(goals[k] || 1000)} følgere</small></div>`).join('')}</div>
    </section>
    <section class="glass card">
      <div class="card-head"><h2>I dag</h2><button class="link" data-go="kalender">Kalender</button></div>
      ${today.length ? today.map((p) => postRow(p)).join('') : '<p class="muted">Intet planlagt i dag.</p>'}
    </section>
    ${pipelineCard()}
    <section class="glass card">
      <div class="card-head"><h2>Til gennemsyn</h2>${review.length ? '<button class="btn primary small" data-act="round">Godkend-runde</button>' : '<button class="link" data-go="kladder">Kladder</button>'}</div>
      ${review.length ? review.map((p) => postRow(p)).join('') : '<p class="muted">Intet venter på dig.</p>'}
    </section>
    ${activationCard()}
    ${workshopCard()}
    <section class="glass card">
      <div class="card-head"><h2>Agenterne lige nu</h2><button class="link" data-go="agenter">Agenter</button></div>
      ${activityList(6)}
    </section>
    <section class="glass card">
      <div class="card-head"><h2>Flest visninger</h2><button class="link" data-go="statistik">Se alle</button></div>
      ${top.length ? top.map((p, i) => `<button class="row-item" data-post="${p.id}"><span class="rank">${i + 1}</span><span class="grow"><b>${esc(p.title)}</b><small>${esc(dateShort(p.published_at || p.scheduled_at || p.created_at))} · ${esc(PLATFORMS[p.platform]?.name)}</small></span><b>${num(p.views)}</b></button>`).join('') : '<p class="muted">Ingen udgivne endnu.</p>'}
    </section>
  </div>`;
}

function viewKalender() {
  const days = [];
  for (let i = -1; i < 13; i++) { const d = new Date(Date.now() + i * 864e5); days.push(d.toLocaleDateString('sv-SE', { timeZone: TZ })); }
  const unscheduled = S.posts.filter((p) => !p.scheduled_at && ['approved', 'review', 'draft'].includes(p.status));
  return `${header('Kalender')}
  <div class="cal">${days.map((k) => {
    const list = scheduledOn(k);
    return `<section class="glass card day ${k === todayKey() ? 'today' : ''} ${list.length ? '' : 'empty'}"><div class="card-head"><h3>${esc(dateLong(`${k}T12:00:00Z`))}</h3><span class="muted small">${list.length} opslag</span></div>
      ${list.length ? list.map((p) => postRow(p)).join('') : '<p class="muted small">Intet planlagt</p>'}</section>`;
  }).join('')}</div>
  ${unscheduled.length ? `<section class="glass card"><h2>Uden tidspunkt</h2>${unscheduled.map((p) => postRow(p)).join('')}</section>` : ''}`;
}

// Bestilte videoer: opgaver til ChatGPT, der starter med "Producér:". ChatGPT tager dem ved sin timekørsel (xx.10).
function nextRun() {
  const d = new Date(); const n = new Date(d); n.setMinutes(10, 0, 0); if (n <= d) n.setHours(n.getHours() + 1);
  return n.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
}
function ordersCard() {
  const orders = S.tasks.filter((t) => t.assignee === 'chatgpt' && /^Producér/i.test(t.title || '') && ['open', 'in_progress', 'blocked'].includes(t.status))
    .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
  if (!orders.length) return '';
  const label = { open: `Starter ca. kl. ${nextRun()}`, in_progress: 'ChatGPT laver den nu', blocked: 'Sidder fast' };
  return `<section class="glass card"><div class="card-head"><h2>Bestilte videoer</h2><span class="muted small">${orders.length}</span></div>
    ${orders.map((t) => `<button class="row-item" data-task="${t.id}"><span class="grow"><b>${esc(t.title.replace(/^Producér:\s*/i, ''))}</b><small>Bestilt ${esc(ago(t.created_at))} · hos ChatGPT</small></span><span class="chip st-${t.status === 'blocked' ? 'rejected' : t.status === 'in_progress' ? 'approved' : 'review'}">${label[t.status]}</span></button>`).join('')}
    <p class="muted small">ChatGPT laver bestilte videoer i sin faste kørsel hvert hele time + 10 min. Færdige videoer lander her under "Til gennemsyn".</p></section>`;
}
function viewKladder() {
  const groups = ['review', 'draft', 'approved', 'scheduled', 'published', 'rejected'];
  return `${header('Kladder')}
  <div class="toolbar">${S.posts.some((p) => p.status === 'review') ? `<button class="btn primary" data-act="round">${ic('check')} Godkend-runde · ${reviewStories().length}</button>` : ''}<button class="btn" data-act="new-post">+ Nyt opslag</button></div>
  ${ordersCard()}
  ${groups.map((g) => {
    const list = S.posts.filter((p) => p.status === g).sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
    if (!list.length) return '';
    return `<section class="glass card"><div class="card-head"><h2>${esc(POST_STATUS[g])}</h2><span class="muted small">${list.length}</span></div>
      ${list.slice(0, g === 'published' ? 30 : 100).map((p) => `<button class="row-item" data-post="${p.id}">
        <span class="grow"><b>${esc(p.title || '(uden titel)')}</b><small>${plat(p.platform)} · ${p.scheduled_at ? `${esc(dateShort(p.scheduled_at))} ${esc(time(p.scheduled_at))}` : 'intet tidspunkt'} · sidst ${who(p.updated_by)}</small>
        ${p.review ? `<small class="review-line">${ic('check')} ${esc(p.review.slice(0, 140))}</small>` : ''}</span>
        ${g === 'review' ? '<span class="chip st-review">Godkend?</span>' : ''}</button>`).join('')}</section>`;
  }).join('')}`;
}

function viewIdeer() {
  const order = ['new', 'approved', 'in_production', 'used', 'rejected'];
  return `${header('Idébank')}
  <div class="toolbar"><button class="btn primary" data-act="new-idea">${ic('plus')} Ny idé</button></div>
  ${order.map((g) => {
    const list = S.ideas.filter((i) => i.status === g);
    if (!list.length) return '';
    return `<section class="glass card"><div class="card-head"><h2>${esc(IDEA_STATUS[g])}</h2><span class="muted small">${list.length}</span></div>
      <div class="idea-grid">${list.map((i) => `<button class="idea ${S.fresh.has(`ideas:${i.id}`) ? 'fresh' : ''}" data-idea="${i.id}">
        <div class="idea-top">${i.score ? `<span class="score">${i.score}/10</span>` : ''}${i.category ? `<span class="chip">${esc(i.category)}</span>` : ''}${who(i.created_by)}</div>
        <b>${esc(i.title)}</b><p>${esc((i.hook || i.angle || '').slice(0, 180))}</p></button>`).join('')}</div></section>`;
  }).join('')}`;
}

function viewStatistik() {
  const st = latestStats();
  const byChannel = (k) => S.stats.filter((r) => r.platform === k).sort((a, b) => a.day.localeCompare(b.day)).slice(-30);
  const spark = (rows, field) => {
    const vals = rows.map((r) => r[field] || 0);
    if (vals.length < 2) return '<div class="muted small">For få dage endnu</div>';
    const max = Math.max(...vals, 1); const w = 260; const h = 56;
    const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * w},${h - (v / max) * (h - 4) - 2}`).join(' ');
    return `<svg viewBox="0 0 ${w} ${h}" class="spark" aria-hidden="true"><polyline points="${pts}" /></svg>`;
  };
  const published = S.posts.filter((p) => p.status === 'published').sort((a, b) => b.views - a.views);
  const pct = (v) => (v == null ? '<span class="muted">–</span>' : `<span class="${v >= 75 ? 'good' : v < 60 ? 'bad' : ''}">${String(v).replace('.', ',')} %</span>`);
  if (!S.conn && !connLoad.busy) connLoad();
  return `${header('Statistik')}
  ${connCard()}
  <div class="grid">${Object.entries(CHANNELS).map(([k, n]) => `<section class="glass card">
    <div class="card-head"><h2>${n}</h2><button class="link" data-stats="${k}">Indtast tal</button></div>
    <div class="big small-big">${num(st[k]?.followers)} <span class="muted small">følgere</span></div>
    <div class="muted">${num(st[k]?.views)} visninger i alt · opdateret ${st[k] ? esc(dateShort(`${st[k].day}T12:00:00Z`)) : '–'}</div>
    ${spark(byChannel(k), 'followers')}</section>`).join('')}</div>
  <section class="glass card"><h2>Alle udgivne opslag</h2>
    <table class="tbl"><thead><tr><th>Opslag</th><th>Platform</th><th>Dato</th><th>Visninger</th><th title="Andel der blev og så videoen i stedet for at swipe væk (YouTube)">Blev</th><th title="Gennemsnitlig visningsprocent (YouTube)">Set %</th><th>Likes</th><th>Delinger</th></tr></thead><tbody>
    ${published.map((p) => `<tr data-post="${p.id}"><td>${esc(p.title)}</td><td>${esc(PLATFORMS[p.platform]?.name)}</td><td>${esc(dateShort(p.published_at || p.scheduled_at || p.created_at))}</td><td>${num(p.views)}</td><td>${pct(p.stayed_pct)}</td><td>${pct(p.avg_view_pct)}</td><td>${num(p.likes)}</td><td>${num(p.shares)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Ingen endnu</td></tr>'}
    </tbody></table></section>`;
}

// Direkte forbindelse til platformenes officielle API (kun læsning af tal)
async function connCall(body) {
  const r = await fetch('/api/connect', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await api.token()}` }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Fejl ${r.status}`);
  return j;
}
async function connLoad() {
  connLoad.busy = true;
  try { S.conn = await connCall({ action: 'status' }); } catch { S.conn = { error: true }; }
  connLoad.busy = false;
  if (S.tab === 'statistik' && !document.querySelector('dialog[open]')) render();
}
function connCard() {
  const c = S.conn;
  if (!c) return '<section class="glass card conn"><h2>Direkte tal fra platformene</h2><p class="muted">Henter …</p></section>';
  if (c.error) return '';
  const rows = ['youtube', 'instagram', 'tiktok'].map((k) => {
    const x = c[k] || {};
    const state = x.connected ? (x.error ? `<span class="bad">Fejl: ${esc(x.error)}</span>` : `Forbundet${x.account ? ` som <b>${esc(x.account)}</b>` : ''}${x.last_sync ? ` · tal hentet ${esc(ago(x.last_sync))}` : ''}`) : x.configured ? 'Klar til at forbinde' : 'Mangler app-nøgler (se guiden)';
    const btn = x.connected ? `<button class="btn small" data-conn-off="${k}">Afbryd</button>` : `<button class="btn ${x.configured ? 'primary' : ''} small" data-conn="${k}" ${x.configured ? '' : 'disabled'}>Forbind</button>`;
    const auto = (x.connected && k !== 'instagram') || (k === 'instagram' && c.zernio?.configured) ? `<label class="auto-toggle"><input type="checkbox" data-autopost="${k}" ${S.settings?.autopost?.[k] ? 'checked' : ''}> Centralen poster selv</label>` : '';
    return `<div class="conn-row"><span class="plat ${{ youtube: 'yt', tiktok: 'tt', instagram: 'ig' }[k]}"><i>${{ youtube: ic('play'), tiktok: ic('note'), instagram: ic('camera') }[k]}</i>${esc(x.name || k)}</span><small class="muted">${state}</small>${auto}${btn}</div>`;
  }).join('');
  const any = ['youtube', 'instagram', 'tiktok'].some((k) => c[k]?.connected);
  const via = c.zernio?.configured ? '<p class="muted small"><b>Postering via Zernio er klar.</b> Fejler Zernio, prøver Centralen sin egen app (YouTube og TikTok).</p>' : '<p class="muted small">Postering via Zernio: læg ZERNIO_API_KEY i Vercel for offentlig udgivelse med det samme. Indtil da bruger Centralen sin egen app (YouTube privat, TikTok i indbakken).</p>';
  return `<section class="glass card conn"><div class="card-head"><h2>Direkte tal fra platformene</h2>${any ? '<button class="btn small" data-conn-sync>Hent tal nu</button>' : ''}</div>
    <p class="muted small">Log ind via platformens eget vindue. Agenterne henter tallene ved hver kørsel. Med "Centralen poster selv" sender Centralen dine godkendte videoer på det planlagte tidspunkt, og intet går ud uden dit Godkend.</p>${via}${rows}</section>`;
}
document.addEventListener('change', async (e) => {
  const t = e.target.closest('[data-autopost]');
  if (!t) return;
  const autopost = { ...(S.settings.autopost || {}), [t.dataset.autopost]: t.checked };
  try { await api.save('settings', { id: 1, autopost }); S.settings.autopost = autopost; toast(t.checked ? 'Centralen poster nu selv dine godkendte videoer her' : 'Slået fra: ChatGPT poster som før'); }
  catch (err) { t.checked = !t.checked; toast(err.message, true); }
});
document.addEventListener('click', async (e) => {
  const on = e.target.closest('[data-conn]'); const off = e.target.closest('[data-conn-off]'); const sync = e.target.closest('[data-conn-sync]');
  if (!on && !off && !sync) return;
  try {
    if (on) { on.disabled = true; location.href = (await connCall({ action: 'start', platform: on.dataset.conn })).url; return; }
    if (off) { await connCall({ action: 'disconnect', platform: off.dataset.connOff }); toast('Forbindelsen er afbrudt'); }
    if (sync) { sync.classList.add('spin'); const r = await connCall({ action: 'sync' }); const bad = Object.values(r).find((x) => x.error); toast(bad ? `Fejl: ${bad.error}` : 'Tal hentet', !!bad); Object.assign(S, await api.loadAll()); }
  } catch (err) { toast(err.message, true); if (on) on.disabled = false; }
  await connLoad();
});
{ const m = new URLSearchParams(location.search).get('forbundet'); if (m) { setTimeout(() => toast(m, /fejl|udløbet|:/i.test(m) && !/forbundet$/.test(m)), 800); history.replaceState(null, '', location.pathname + location.hash); } }

function viewStrategi() {
  const s = S.settings;
  const goals = s.goals || {};
  return `${header('Mål & strategi')}
  <form id="strategy-form" class="stack">
    <section class="glass card"><h2>Mål (følgere)</h2><div class="goal-grid">
      ${Object.entries(CHANNELS).map(([k, n]) => `<label>${n}<input type="number" min="0" name="goal_${k}" value="${Number(goals[k] || 1000)}"></label>`).join('')}</div></section>
    <section class="glass card"><h2>Strategi</h2><textarea name="strategy" rows="8">${esc(s.strategy)}</textarea></section>
    <section class="glass card"><h2>Stilregler</h2><p class="muted small">Begge agenter læser dem, før de laver noget.</p><textarea name="style_rules" rows="8">${esc(s.style_rules)}</textarea></section>
    <div class="toolbar"><button class="btn primary">Gem</button>${s.updated_by ? `<span class="muted small">Sidst ændret af ${who(s.updated_by)}</span>` : ''}</div>
  </form>`;
}

// Poster Centralen selv på denne platform? (slås til under Statistik)
const AUTO_FAM = { youtube_shorts: 'youtube', tiktok: 'tiktok', instagram_reel: 'instagram', instagram_feed: 'instagram' };
const autoFor = (platform) => !!(AUTO_FAM[platform] && S.settings?.autopost?.[AUTO_FAM[platform]]);
const PUB_STATE = { uploading: 'Centralen sender videoen nu', done: 'Udgivet af Centralen', private: 'Uploadet, men låst som privat: gør den offentlig i YouTube Studio', inbox: 'Ligger i TikTok-indbakken: åbn TikTok og tryk Post', error: 'Upload fejlede' };

function activityList(limit = 50) {
  const list = S.activity.slice(0, limit);
  if (!list.length) return '<p class="muted">Ingen handlinger endnu. Når Claude eller ChatGPT gør noget, står det her med det samme.</p>';
  return `<ul class="log">${list.map((a) => `<li class="${S.fresh.has(`activity:${a.id}`) ? 'fresh' : ''}">${who(a.actor)}<span class="grow">${esc(a.summary)}</span><time>${esc(ago(a.created_at))}</time></li>`).join('')}</ul>`;
}

function viewAgenter() {
  const t = S.settings.daily_targets || {};
  const mcp = `${location.origin}/mcp`;
  const lastOf = (a) => S.activity.find((x) => x.actor === a);
  const tasks = S.tasks.filter((x) => x.status !== 'done').concat(S.tasks.filter((x) => x.status === 'done').slice(0, 10));
  return `${header('Agenter')}
  <div class="grid">
    <section class="glass card">
      <div class="card-head"><h2>Opslag pr. dag</h2><span class="label">DAGLIGT</span></div>
      ${TARGETS.map((k) => `<div class="stepper">${plat(k)}<span class="grow"></span>
        <button class="round" data-target="${k}" data-d="-1" ${!(t[k] > 0) ? 'disabled' : ''} aria-label="Færre">${ic('minus')}</button><b>${Number(t[k] || 0)}</b>
        <button class="round" data-target="${k}" data-d="1" aria-label="Flere">+</button></div>`).join('')}
      <p class="muted small">Agenterne læser dagsmålene, hver gang de starter. 0 stopper nye opslag i formatet.</p>
    </section>
    ${['claude', 'chatgpt'].map((a) => {
      const l = lastOf(a);
      const mine = S.tasks.filter((x) => (x.assignee === a || x.assignee === 'any') && x.status !== 'done').length;
      return `<section class="glass card agent ${a}">
        <div class="label">${a === 'claude' ? 'ANTHROPIC · OPUS 5.5' : 'OPENAI · GPT-6.3 ASTRA'}</div>
        <h2>${actor(a).icon} ${actor(a).name}</h2>
        <p class="status-line"><span class="dot ${l && Date.now() - new Date(l.created_at) < 36e5 ? 'live' : ''}"></span>${l ? `Sidst aktiv ${esc(ago(l.created_at))}` : 'Ikke forbundet endnu'}</p>
        <p>${l ? esc(l.summary) : 'Forbind via MCP nedenfor.'}</p>
        <p class="muted small">${mine} åbne opgaver</p>
        <button class="btn light" data-act="task" data-assignee="${a}">Giv ${actor(a).name} en opgave</button></section>`;
    }).join('')}
    <section class="glass card span2">
      <div class="card-head"><h2>Live agent-log</h2><span class="pill small"><span class="dot live"></span> live</span></div>
      ${activityList(60)}
    </section>
    <section class="glass card span2">
      <div class="card-head"><h2>Opgaver</h2><button class="btn primary small" data-act="task">+ Ny opgave</button></div>
      ${tasks.length ? tasks.map((x) => `<button class="row-item" data-task="${x.id}"><span class="grow"><b>${esc(x.title)}</b><small>til ${x.assignee === 'any' ? 'begge agenter' : who(x.assignee)} · fra ${who(x.created_by)} · ${esc(ago(x.created_at))}</small>${x.result ? `<small class="review-line">${esc(x.result.slice(0, 160))}</small>` : ''}</span>${statusChip(x.status, TASK_STATUS)}</button>`).join('') : '<p class="muted">Ingen opgaver.</p>'}
    </section>
    <section class="glass card span2">
      <h2>Forbind en agent</h2>
      <p>Begge agenter bruger den samme MCP-server med OAuth-login. Du godkender hver af dem én gang.</p>
      <div class="copy"><code>${esc(mcp)}</code><button class="btn small" data-copy="${esc(mcp)}">Kopiér</button></div>
      <div class="two">
        <div><b>Claude</b><ol><li>claude.ai → Indstillinger → <b>Connectors</b> → <b>Add custom connector</b>.</li><li>Navn: <i>OddBlink Central</i>, URL: adressen ovenfor.</li><li>Tryk <b>Connect</b>, log ind her og tryk <b>Giv adgang</b>.</li></ol></div>
        <div><b>ChatGPT</b><ol><li>ChatGPT → Indstillinger → <b>Apps</b> → Avanceret → slå <b>Udviklertilstand</b> til.</li><li><b>Opret app</b>: navn <i>OddBlink Central</i>, MCP-URL ovenfor, godkendelse <b>OAuth</b>.</li><li>Log ind her og tryk <b>Giv adgang</b>. Slå appen til i OddBlink-tråden.</li></ol></div>
      </div>
    </section>
  </div>`;
}

function viewBeskeder() {
  const msgs = [...S.messages].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
  const shown = S.to === 'both' ? msgs : msgs.filter((m) => [m.sender, m.recipient].includes(S.to) || (m.recipient === 'both' && m.sender === 'priess'));
  const bubble = (m) => {
    const mine = m.sender === 'priess';
    const a = actor(m.sender);
    const readers = (m.read_by || []).filter((r) => r !== m.sender).map((r) => actor(r).name);
    return `<div class="msg ${mine ? 'mine' : a.cls} ${S.fresh.has(`messages:${m.id}`) ? 'pop' : ''}">
      ${mine ? '' : `<span class="avatar ${a.cls}">${a.icon}</span>`}
      <div class="bubble"><div class="msg-meta">${mine ? `til ${esc(TO_NAMES[m.recipient] || m.recipient)}` : `${esc(a.name)}${m.recipient !== 'priess' && m.recipient !== 'both' ? ` → ${esc(TO_NAMES[m.recipient] || m.recipient)}` : ''}`} · ${esc(time(m.created_at))}${dayKey(m.created_at) !== todayKey() ? ` · ${esc(dateShort(m.created_at))}` : ''}</div>
      <div class="msg-body">${fmt(m.body)}</div>
      ${mine ? `<div class="msg-read">${readers.length ? `${ic('check')} Læst af ${esc(readers.join(' og '))}` : 'Venter på at blive læst'}</div>` : ''}</div></div>`;
  };
  return `${header('Beskeder')}
  <div class="chat-layout">
    <section class="glass card chat">
      <div class="seg" role="tablist">${Object.entries(TO_NAMES).map(([k, n]) => `<button class="seg-btn ${S.to === k ? 'on' : ''}" data-to="${k}">${k === 'both' ? 'Begge' : `${actor(k).icon} ${n}`}</button>`).join('')}</div>
      <div class="thread" id="thread">${shown.length || S.typing.size ? shown.map(bubble).join('') + [...S.typing].map((a) => `<div class="msg ${actor(a).cls} typing"><span class="avatar ${actor(a).cls}">${actor(a).icon}</span><div class="bubble"><div class="msg-meta">${esc(actor(a).name)} skriver</div><span class="dots"><i></i><i></i><i></i></span></div></div>`).join('') : `<div class="empty"><div class="empty-ico">${ic('message')}</div><p>Skriv den første besked til ${esc(TO_NAMES[S.to])}.</p></div>`}</div>
      <form class="composer" id="composer">
        <textarea id="draft" name="body" rows="1" placeholder="Skriv til ${esc(TO_NAMES[S.to])} …" required>${esc(S.draft)}</textarea>
        <button class="send" aria-label="Send">${ic('up')}</button>
      </form>
    </section>
    <aside class="stack">
      <section class="glass card">
        <h2>Tal med dem direkte</h2>
        <p class="muted small">Begge har et projekt, der hedder oddblink. Der kan du skrive til dem og få svar med det samme.</p>
        <a class="btn project claude" href="${PROJECT_LINKS.claude}" target="_blank" rel="noopener">${ic('claude')} Åbn oddblink i Claude</a>
        <a class="btn project chatgpt" href="${PROJECT_LINKS.chatgpt}" target="_blank" rel="noopener">${ic('chatgpt')} Åbn oddblink i ChatGPT</a>
      </section>
      <section class="glass card">
        <h2>Hvornår svarer de?</h2>
        <p class="muted small">Med det samme. Claude og ChatGPT svarer her i chatten på få sekunder og kan slå op og rette i Centralen imens. De læser også beskederne ved deres faste kørsler.</p>
      </section>
    </aside>
  </div>`;
}

const VIEWS = { overblik: viewOverblik, kalender: viewKalender, kladder: viewKladder, ideer: viewIdeer, statistik: viewStatistik, strategi: viewStrategi, agenter: viewAgenter, beskeder: viewBeskeder };

function render() {
  if (!VIEWS[S.tab]) S.tab = 'overblik';
  const sameTab = S.shownTab === S.tab;
  const scroll = sameTab ? scroller().scrollTop : 0;
  const draftEl = $('#draft');
  const focused = draftEl && document.activeElement === draftEl;
  const caret = focused ? [draftEl.selectionStart, draftEl.selectionEnd] : null;
  const oldThread = sameTab ? $('#thread') : null;
  const threadAtBottom = !oldThread || oldThread.scrollHeight - oldThread.scrollTop - oldThread.clientHeight < 80;
  const threadTop = oldThread?.scrollTop || 0;
  const prevInd = $('.tab-ind')?.getBoundingClientRect();
  const navPrev = $('.topbar nav')?.getBoundingClientRect();
  const navScroll = $('.topbar nav')?.scrollLeft || 0;
  const unread = S.messages.filter((m) => m.sender !== 'priess' && !(m.read_by || []).includes('priess')).length;
  const sideStats = latestStats();
  $('#app').innerHTML = `<header class="glass topbar">
      <div class="brand"><img src="assets/logo-192.png" class="logo" alt="" width="36" height="36"><span>ODD<b>BLINK</b></span>${api.mode === 'demo' ? '<span class="chip">demo</span>' : ''}</div>
      <nav><span class="tab-ind" aria-hidden="true"></span>${TABS.map(([k, n, i]) => `<button class="tab ${MORE.includes(k) ? 'extra' : ''} ${S.tab === k ? 'on' : ''}" data-go="${k}"><i>${i}</i>${n}${k === 'beskeder' && unread ? `<span class="badge">${unread}</span>` : ''}</button>`).join('')}<button class="tab more ${MORE.includes(S.tab) ? 'on' : ''}" data-act="more"><i>${ic('more')}</i>${MORE.includes(S.tab) ? esc(TABS.find((t) => t[0] === S.tab)[1].split(' ')[0]) : 'Mere'}</button></nav>
      <div class="side-channels"><div class="label">KANALER</div>${Object.entries(CHANNELS).map(([k, n]) => `<button class="side-ch" data-go="statistik"><span class="plat ${{ youtube: 'yt', tiktok: 'tt', instagram: 'ig' }[k]}"><i>${{ youtube: ic('play'), tiktok: ic('note'), instagram: ic('camera') }[k]}</i>${n}</span><small>${num(sideStats[k]?.followers)}</small></button>`).join('')}</div>
      <div class="side-foot">
        <button class="icon-btn bell ${S.push ? 'on' : ''}" data-act="push" aria-label="Notifikationer" title="${S.push ? 'Notifikationer er slået til' : 'Slå notifikationer til'}">${ic(S.push ? 'bell' : 'bellOff')}</button>
        <button class="icon-btn" data-act="refresh" aria-label="Opdater" title="Opdater">${ic('refresh')}</button>
        <button class="link small" data-act="logout">Log ud</button>
      </div>
    </header>
    <main class="${S.enter ? 'enter' : ''} ${S.tab === 'beskeder' ? 'chat-page' : ''}">${VIEWS[S.tab]()}</main>
    ${S.tab === 'beskeder' ? '' : `<button class="note-fab" data-act="note" aria-label="Ny idé til Claude" title="Ny idé til Claude">${ic('idea')}</button>`}`;
  S.enter = false;
  S.shownTab = S.tab;
  scroller().scrollTop = scroll;
  const nav = $('.topbar nav');
  if (nav) nav.scrollLeft = navScroll; // menuen i bunden (telefon) springer ikke tilbage
  placeIndicator(prevInd, navPrev);
  centerTab(nav);
  const d = $('#draft');
  if (d) {
    autoGrow(d);
    if (focused) { d.focus(); d.setSelectionRange(...caret); }
    const t = $('#thread');
    // bliv hvor du var i samtalen; er du nederst (eller har lige sendt), så følg med ned
    if (t) t.scrollTop = threadAtBottom || S.stickBottom ? t.scrollHeight : threadTop;
    S.stickBottom = false;
  }
  if (S.tab === 'beskeder') markRead();
}

// Den glidende "pille" under den valgte fane: start hvor den var, og glid hen til den nye
function placeIndicator(prev, navPrev) {
  const ind = $('.tab-ind'); const on = [...document.querySelectorAll('.tab.on')].find((t) => t.offsetParent); const nav = $('.topbar nav');
  if (!ind || !on || !nav) return;
  const n = nav.getBoundingClientRect(); const r = on.getBoundingClientRect();
  const to = `translate(${r.left - n.left + nav.scrollLeft}px, ${r.top - n.top}px)`;
  if (prev && navPrev && prev.width) {
    ind.style.transition = 'none';
    ind.style.width = `${prev.width}px`; ind.style.height = `${prev.height}px`;
    ind.style.transform = `translate(${prev.left - navPrev.left + nav.scrollLeft}px, ${prev.top - navPrev.top}px)`;
    ind.getBoundingClientRect();
    ind.style.transition = '';
  }
  ind.style.width = `${r.width}px`; ind.style.height = `${r.height}px`; ind.style.transform = to;
  ind.classList.add('ready');
}
// Telefon: rul menuen i bunden, så den valgte fane står i midten
function centerTab(nav) {
  const on = [...document.querySelectorAll('.tab.on')].find((t) => t.offsetParent);
  if (!nav || !on || nav.scrollWidth <= nav.clientWidth) return;
  const left = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  nav.scrollTo({ left: Math.max(0, left), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
const autoGrow = (el) => { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 220)}px`; };

async function markRead() {
  const mine = S.messages.filter((m) => m.sender !== 'priess' && !(m.read_by || []).includes('priess'));
  for (const m of mine) { m.read_by = [...(m.read_by || []), 'priess']; api.save('messages', { id: m.id, read_by: m.read_by }).catch(() => {}); }
}

// Er der kommet en ny udgave af appen (nyt design/nye funktioner)? Så genindlæs hele siden.
async function newVersion() {
  try {
    const html = await (await fetch('/?v=' + Date.now(), { cache: 'no-store' })).text();
    const live = (html.match(/js\/app\.js\?v=(\d+)/)?.[1] || '') + '/' + (html.match(/styles\.css\?v=(\d+)/)?.[1] || '');
    const mine = (document.querySelector('script[src*="js/app.js"]')?.src.match(/v=(\d+)/)?.[1] || '') + '/' + (document.querySelector('link[href*="styles.css"]')?.href.match(/v=(\d+)/)?.[1] || '');
    return live !== '/' && live !== mine;
  } catch { return false; }
}
// Genindlæs uden om browserens/Mac-appens cache (en almindelig reload kan hente den gamle side igen)
const hardReload = () => { const t = +sessionStorage.getItem('ob-reload') || 0; if (Date.now() - t < 60000) return location.reload(); sessionStorage.setItem('ob-reload', Date.now()); location.replace(location.pathname + '?v=' + Date.now() + location.hash); };
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]') && await newVersion()) hardReload();
});
setTimeout(async () => { if (!document.querySelector('dialog[open]') && await newVersion()) hardReload(); }, 1500);
// Opdater-knappen gør det samme som ⌘R: henter den nyeste udgave af hele appen og alle data (uden åbningsanimation)
function refresh(btn) {
  btn?.classList.add('spin');
  sessionStorage.setItem('ob-quick', '1');
  sessionStorage.removeItem('ob-reload');
  setTimeout(() => location.replace(location.pathname + '?v=' + Date.now() + location.hash), 150);
}

// ---------- dialoger ----------
function modal(html, onSubmit) {
  const d = document.createElement('dialog');
  d.className = 'glass modal';
  d.innerHTML = `<div class="sheet-grab" aria-hidden="true"></div><button class="sheet-x" type="button" aria-label="Luk">${ic('close')}</button><form method="dialog" class="stack">${html}</form>`;
  document.body.append(d);
  document.documentElement.classList.add('sheet-open');
  d.addEventListener('close', () => { d.remove(); if (!document.querySelector('dialog[open]')) document.documentElement.classList.remove('sheet-open'); });
  d.querySelector('.sheet-x').addEventListener('click', () => d.close());
  // tryk uden for arket lukker det
  d.addEventListener('pointerdown', (e) => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  });
  // træk arket ned for at lukke (telefon)
  let y0 = null; let dy = 0;
  d.addEventListener('touchstart', (e) => { y0 = d.scrollTop <= 0 && !e.target.closest('textarea, input, select, video, iframe') ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  d.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    if (dy > 0) { d.style.transition = 'none'; d.style.transform = `translateY(${dy}px)`; }
  }, { passive: true });
  d.addEventListener('touchend', () => {
    if (y0 == null) return;
    y0 = null; d.style.transition = 'transform .3s var(--ease)';
    if (dy > 110) { d.style.transform = 'translateY(100%)'; setTimeout(() => d.close(), 220); } else d.style.transform = '';
  });
  d.querySelector('form').addEventListener('submit', async (e) => {
    const btn = e.submitter;
    if (btn?.value === 'cancel') return;
    e.preventDefault();
    try { await onSubmit(new FormData(e.target), btn?.value, d); d.close(); } catch { /* toast viser fejlen */ }
  });
  d.showModal();
  return d;
}
const field = (label, name, value = '', type = 'text', extra = '') => `<label>${label}${type === 'textarea'
  ? `<textarea name="${name}" rows="${extra || 4}">${esc(value)}</textarea>`
  : `<input type="${type}" name="${name}" value="${esc(value)}" ${extra}>`}</label>`;
const select = (label, name, map, value) => `<label>${label}<select name="${name}">${Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === value ? 'selected' : ''}>${esc(typeof v === 'string' ? v : v.name)}</option>`).join('')}</select></label>`;
const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const lines = (s) => String(s || '').split(/[\n,]/).map((x) => x.trim().replace(/^#/, '')).filter(Boolean);
const srcText = (arr) => (arr || []).map((s) => (s.title ? `${s.title} | ${s.url}` : s.url)).join('\n');
const parseSrc = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [a, b] = l.split('|').map((x) => x.trim()); return b ? { title: a, url: b } : { title: '', url: a }; });

// Videoen øverst i opslaget: afspil den, eller upload den, hvis den mangler
// En karrusel gemmes som flere links i media_url, adskilt af mellemrum/linjeskift
const mediaList = (url) => String(url || '').split(/\s+/).filter(Boolean);
function mediaEmbed(url) {
  const list = mediaList(url);
  if (list.length > 1) {
    const imgs = list.map(safeUrl).filter(Boolean);
    return `<div class="carousel">${imgs.map((u, i) => `<img src="${u}" alt="Billede ${i + 1} af ${imgs.length}" loading="lazy">`).join('')}</div><span class="carousel-n">${imgs.length} billeder · swipe</span>`;
  }
  const u = safeUrl(list[0] || url);
  if (!u) return '';
  const yt = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{6,})/);
  if (yt) return `<iframe src="https://www.youtube-nocookie.com/embed/${yt[1]}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
  const drive = u.match(/drive\.google\.com\/file\/d\/([\w-]+)/);
  if (drive) return `<iframe src="https://drive.google.com/file/d/${drive[1]}/preview" allow="autoplay" allowfullscreen></iframe><a class="btn small drive-open" href="https://drive.google.com/file/d/${drive[1]}/view" target="_blank" rel="noopener">${ic('play')} Åbn i Google Drev</a>`;
  if (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(u)) return `<img src="${u}" alt="">`;
  if (/\.(mp4|mov|webm|m4v)(\?|$)/i.test(u) || u.startsWith('blob:') || u.includes('/storage/v1/object/')) return `<video src="${u}" controls playsinline preload="metadata"></video>`;
  return `<a class="btn" href="${u}" target="_blank" rel="noopener">${ic('play')} Åbn videoen</a>`;
}
// Links, der kun virker, når man er logget ind i ChatGPT, kan ikke afspilles her
const chatgptOnly = (u) => /^https?:\/\/([\w-]+\.)?(chatgpt\.com|openai\.com|oaiusercontent\.com)\//i.test(String(u || ''));
function mediaBlock(p) {
  const playable = p.media_url && !chatgptOnly(p.media_url);
  const empty = chatgptOnly(p.media_url)
    ? '<div class="media-empty"><b>Videoen ligger kun i ChatGPT</b><span class="muted small">ChatGPT er bedt om at uploade den hertil. Du kan også uploade filen selv.</span></div>'
    : '<div class="media-empty"><b>Ingen video endnu</b><span class="muted small">Upload filen her, eller bed agenten lægge et link i opslaget.</span></div>';
  return `<div class="media ${playable ? '' : 'none'}" data-media="${p.id}">
    ${playable ? mediaEmbed(p.media_url) : empty}
    <label class="btn small upload">${playable ? 'Skift video' : `${ic('upload')} Upload video`}<input type="file" accept="video/*,image/*" hidden data-upload="${p.id}"></label>
  </div>`;
}
document.addEventListener('change', async (e) => {
  const inp = e.target.closest?.('[data-upload]');
  if (!inp || !inp.files?.[0]) return;
  const id = Number(inp.dataset.upload); const box = inp.closest('.media');
  box?.classList.add('busy');
  try {
    const url = await api.uploadMedia(inp.files[0]);
    const saved = await api.save('posts', { id, media_url: url });
    const p = S.posts.find((x) => x.id === id); if (p) Object.assign(p, saved);
    const mf = box?.closest('form')?.querySelector('[name="media_url"]'); if (mf) mf.value = url;
    if (box) box.outerHTML = mediaBlock(p || saved);
    toast('Videoen er uploadet');
  } catch (err) { toast(err.message, true); box?.classList.remove('busy'); }
});

function openPost(id) {
  const p = id ? S.posts.find((x) => x.id === id) : { platform: 'youtube_shorts', status: 'draft', hashtags: [], people: [], sources: [] };
  if (!p) return;
  const sources = (p.sources || []).filter((s) => safeUrl(s.url)).map((s) => `<a href="${safeUrl(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a>`).join(' · ');
  modal(`<div class="modal-head"><h2>${id ? esc(p.title || 'Opslag') : 'Nyt opslag'}</h2>${id ? `<small class="muted">Oprettet af ${who(p.created_by)} · sidst ændret af ${who(p.updated_by)}</small>` : ''}</div>
    ${id ? mediaBlock(p) : ''}
    ${p.publish_state ? `<div class="note ${p.publish_state === 'error' ? 'bad' : ''}"><b>Centralen poster:</b> ${esc(PUB_STATE[p.publish_state] || p.publish_state)}${p.publish_error ? ` · ${esc(p.publish_error)}` : ''}</div>` : p.autopost && p.status === 'approved' ? `<div class="note"><b>Centralen poster selv</b> på det planlagte tidspunkt.</div>` : ''}
    ${p.review ? `<div class="note">${ic('check')} <b>Kvalitetskontrol:</b> ${esc(p.review)}</div>` : ''}
    <div class="two">${select('Platform', 'platform', PLATFORMS, p.platform)}${select('Status', 'status', POST_STATUS, p.status)}</div>
    ${field('Titel', 'title', p.title)}${field('Hook (første sekunder)', 'hook', p.hook, 'textarea', 2)}
    ${field('Manuskript', 'script', p.script, 'textarea', 8)}${field('Caption', 'caption', p.caption, 'textarea', 3)}
    <div class="two">${field('Hashtags (komma)', 'hashtags', (p.hashtags || []).join(', '))}${field('Personer/billeder (komma)', 'people', (p.people || []).join(', '))}</div>
    ${field('Kilder (én pr. linje: titel | https://…)', 'sources', srcText(p.sources), 'textarea', 3)}${sources ? `<p class="small">${sources}</p>` : ''}
    <div class="two">${field('Planlagt', 'scheduled_at', toLocalInput(p.scheduled_at), 'datetime-local')}${field('Link til opslaget', 'post_url', p.post_url, 'url')}</div>
    ${field('Video/billede (link)', 'media_url', p.media_url, 'url')}
    <div class="four">${field('Visninger', 'views', p.views || 0, 'number', 'min="0"')}${field('Likes', 'likes', p.likes || 0, 'number', 'min="0"')}${field('Kommentarer', 'comments', p.comments || 0, 'number', 'min="0"')}${field('Delinger', 'shares', p.shares || 0, 'number', 'min="0"')}</div>
    ${field('Noter', 'notes', p.notes, 'textarea', 2)}
    <div class="row end">${id ? '<button class="btn danger" value="delete" formnovalidate>Slet</button>' : ''}<span class="grow"></span>
      <button class="btn" value="cancel" formnovalidate>Luk</button>
      ${id && ['review', 'draft'].includes(p.status) ? '<button class="btn" value="save">Gem</button><button class="btn" value="reject">Drop</button><button class="btn primary" value="approve">' + ic('check') + ' Godkend</button>' : '<button class="btn primary" value="save">Gem</button>'}</div>`,
  async (f, action) => {
    if (action === 'delete') { if (!confirm('Slet opslaget?')) throw new Error('Annulleret'); await run(() => api.remove('posts', id), 'Slettet'); await api.log('delete_post', `Slettede "${p.title}"`, 'post', id); return; }
    const row = {
      id: id ?? undefined, platform: f.get('platform'), status: f.get('status'), title: f.get('title'), hook: f.get('hook'), script: f.get('script'), caption: f.get('caption'),
      hashtags: lines(f.get('hashtags')), people: lines(f.get('people')), sources: parseSrc(f.get('sources')),
      scheduled_at: f.get('scheduled_at') ? new Date(f.get('scheduled_at')).toISOString() : null, post_url: f.get('post_url'), media_url: f.get('media_url'),
      views: Number(f.get('views')) || 0, likes: Number(f.get('likes')) || 0, comments: Number(f.get('comments')) || 0, shares: Number(f.get('shares')) || 0, notes: f.get('notes'),
    };
    if (action === 'approve') { row.status = 'approved'; row.autopost = autoFor(row.platform); }
    if (action === 'reject') row.status = 'rejected';
    if (!id) { delete row.id; row.created_by = 'priess'; }
    const saved = await run(() => api.save('posts', row), action === 'approve' ? 'Godkendt' : 'Gemt');
    if (action === 'approve' || action === 'reject' || p.status !== row.status) await api.log(action === 'approve' ? 'approve_post' : 'update_post', `${action === 'approve' ? 'Godkendte' : action === 'reject' ? 'Droppede' : 'Opdaterede'} "${saved.title}"${action === 'save' ? ` → ${POST_STATUS[row.status]}` : ''}`, 'post', saved.id);
  });
}

// Hurtig idé: skriv løst, så gemmes den i idébanken og Claude undersøger den live
function openNote() {
  if (document.querySelector('dialog.note[open]')) return;
  const d = modal(`<div class="modal-head"><h2>${ic('idea')} Ny idé</h2><small class="muted">Skriv den bare løst. Claude finder fakta, kilder, vinkel og hook og svarer dig i Beskeder.</small></div>
    <textarea name="note" class="note-text" rows="5" placeholder="Fx: Drake har en 50 m lang privatjet. Hvad koster den?" required maxlength="2000"></textarea>
    <div class="row end"><button class="link small" value="form" formnovalidate type="submit">Udfyld selv</button><span class="grow"></span><button class="btn primary" value="send">${ic('claude')} Send til Claude</button></div>`,
  async (f, action) => {
    if (action === 'form') { setTimeout(() => openIdea(null), 0); return; }
    const text = String(f.get('note') || '').trim();
    if (!text) throw new Error('tom');
    const first = text.split('\n')[0].trim();
    const title = first.length > 80 ? `${first.slice(0, 77).trim()}…` : first;
    const idea = await run(() => api.save('ideas', { title, angle: text, status: 'new', created_by: 'priess', notes: 'Hurtig note fra priess. Claude undersøger den.', people: [], sources: [] }));
    await api.log('add_idea', `Ny idé (note): "${idea.title}"`, 'idea', idea.id);
    const msg = await api.save('messages', { sender: 'priess', recipient: 'claude', read_by: ['priess'], body: `💡 Ny idé #${idea.id} fra min note:\n${text}\n\nUndersøg den: tjek at den holder, find 2-3 gode kilder, og skriv vinkel, hook, kategori, personer og en score 1-10 ind på idé #${idea.id} med update_idea. Svar mig kort med din vurdering, og om den skal bestilles som video.` });
    toast('Sendt til Claude · svaret kommer i Beskeder');
    askAgents(msg);
  });
  d.classList.add('note');
  if (!touch()) setTimeout(() => d.querySelector('textarea')?.focus(), 80);
  return d;
}

// Godkend-runde: én historie ad gangen. Shorts, TikTok og Reel af samme historie godkendes med ét tryk.
const storyKey = (p) => (p.idea_id ? `i${p.idea_id}` : '') || String(p.title || '').toLowerCase().replace(/[^a-z0-9$]+/g, ' ').trim();
function reviewStories() {
  const map = new Map();
  for (const p of S.posts.filter((x) => x.status === 'review').sort((a, b) => (a.scheduled_at || '9').localeCompare(b.scheduled_at || '9'))) {
    const k = storyKey(p);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(p);
  }
  return [...map.values()];
}
function roundHtml(list, i) {
  const g = list[i]; const main = g.find((p) => p.media_url) || g[0];
  return `<div class="modal-head"><div class="eyebrow">GODKEND-RUNDE · ${i + 1} AF ${list.length}</div><h2>${esc(main.title || '(uden titel)')}</h2></div>
    ${mediaBlock(main)}
    <div class="round-plats">${g.map((p) => `<span class="chip">${plat(p.platform)} · ${p.scheduled_at ? `${esc(dateShort(p.scheduled_at))} ${esc(time(p.scheduled_at))}` : 'intet tidspunkt'}${p.media_url ? '' : ' · mangler fil'}</span>`).join('')}</div>
    ${main.hook ? `<p><b>Hook:</b> ${esc(main.hook)}</p>` : ''}
    ${main.caption ? `<details><summary>Caption og kilder</summary><p class="pre small">${esc(main.caption)}</p></details>` : ''}
    ${main.review ? `<p class="review-line small">${ic('check')} ${esc(main.review.slice(0, 400))}</p>` : ''}
    <label>Kommentar til ChatGPT (kun hvis den skal rettes)<textarea name="comment" rows="2" placeholder="Fx: kortere hook, andet billede på slide 2"></textarea></label>
    <div class="row end round-btns"><button class="btn" value="skip" formnovalidate>Spring over</button><button class="btn danger" value="fix" formnovalidate>Ret</button><span class="grow"></span>
      <button class="btn primary" value="ok">${ic('check')} Godkend og planlæg${g.length > 1 ? ` (${g.length})` : ''}</button></div>`;
}
function openRound() {
  const list = reviewStories();
  if (!list.length) return toast('Intet venter på dig');
  let i = 0; let done = 0;
  const d = modal(roundHtml(list, i), async (f, action) => {
    const g = list[i];
    if (action === 'ok') {
      // Kun status ændres: et nyere medielink fra agenten bliver aldrig overskrevet
      for (const p of g) await api.save('posts', { id: p.id, status: 'approved', autopost: autoFor(p.platform) });
      await api.log('approve_post', `Godkendte "${g[0].title}" (${g.map((p) => PLATFORMS[p.platform]?.name || p.platform).join(', ')})`, 'post', g[0].id);
      // Bestil aktiveringen med det samme, så ChatGPT sætter opslagene i kø på platformene ved næste kørsel
      const when = (p) => (p.scheduled_at ? `${dateShort(p.scheduled_at)} kl. ${time(p.scheduled_at)}` : 'første ledige plads (intet tidspunkt sat)');
      const manual = g.filter((p) => !autoFor(p.platform));
      if (manual.length) await api.save('tasks', { title: `Aktivér: ${g[0].title}`, assignee: 'chatgpt', created_by: 'priess',
        details: `priess har godkendt og vil have dem planlagt:\n${manual.map((p) => `#${p.id} ${PLATFORMS[p.platform]?.name || p.platform} · ${when(p)}`).join('\n')}\nSæt dem i kø på platformen (vidIQ/Studio/Meta/TikTok) med præcis den godkendte fil og tekst. Sæt derefter status scheduled og skriv første linje i review som "Udgivelse · <hvor> · <tid> · <id/link>". Ingen dubletter. Kan et opslag ikke aktiveres, så meld opgaven blokeret med grunden.${manual.length < g.length ? `\nRør IKKE ${g.filter((p) => autoFor(p.platform)).map((p) => `#${p.id}`).join(', ')}: dem poster Centralen selv.` : ''}` }).catch(() => {});
      done += 1;
    } else if (action === 'fix') {
      const c = String(f.get('comment') || '').trim();
      if (!c) { toast('Skriv hvad der skal rettes', true); throw new Error('mangler kommentar'); }
      for (const p of g) await api.save('posts', { id: p.id, status: 'draft' });
      const t = await api.save('tasks', { title: `Ret: ${g[0].title}`, details: `priess vil have rettet opslag ${g.map((p) => `#${p.id}`).join(', ')}: ${c}\nLæg den rettede version ind og sæt status review igen.`, assignee: 'chatgpt', created_by: 'priess' });
      await api.log('create_task', `Sendte "${g[0].title}" til rettelse: ${c.slice(0, 120)}`, 'task', t.id);
    }
    i += 1;
    if (i < list.length) { d.querySelector('form').innerHTML = roundHtml(list, i); d.scrollTop = 0; throw new Error('næste'); }
    toast(done ? `Færdig · ${done} ${done === 1 ? 'historie' : 'historier'} godkendt` : 'Runden er færdig');
  });
  d.classList.add('round');
}

// Videofabrikken (GitHub) laver videoen ud fra manuskript og kilder; den kigger efter "#fabrik" hver halve time
async function orderFactory(id, el) {
  const p = S.posts.find((x) => x.id === id);
  if (!p || /#fabrik/.test(p.notes || '')) return;
  const same = S.posts.filter((x) => x.title === p.title && !x.media_url && ['draft', 'review'].includes(x.status));
  for (const x of same) await run(() => api.save('posts', { id: x.id, status: 'draft', notes: `${(x.notes || '').trim()}\n#fabrik`.trim() }));
  await api.log('fabrik', `Bestilte video i videofabrikken: "${p.title}" (${same.length} platforme)`, 'post', p.id);
  if (el) el.textContent = 'I kø hos videofabrikken';
  toast('Bestilt · videoen er klar om ca. 30-45 min.');
}

function openIdea(id) {
  const i = id ? S.ideas.find((x) => x.id === id) : { status: 'new', people: [], sources: [] };
  if (!i) return;
  modal(`<div class="modal-head"><h2>${id ? esc(i.title) : 'Ny idé'}</h2>${id ? `<small class="muted">Fra ${who(i.created_by)} · ${esc(ago(i.created_at))}</small>` : ''}</div>
    ${field('Titel', 'title', i.title, 'text', 'required')}${field('Historien', 'angle', i.angle, 'textarea', 4)}${field('Hook', 'hook', i.hook, 'textarea', 2)}
    <div class="three">${field('Kategori', 'category', i.category)}${field('Score 1-10', 'score', i.score ?? '', 'number', 'min="1" max="10"')}${select('Status', 'status', IDEA_STATUS, i.status)}</div>
    ${field('Personer/billeder (komma)', 'people', (i.people || []).join(', '))}${field('Kilder (titel | https://…)', 'sources', srcText(i.sources), 'textarea', 3)}
    ${field('Noter', 'notes', i.notes, 'textarea', 2)}
    <div class="row end">${id ? '<button class="btn danger" value="delete" formnovalidate>Slet</button>' : ''}<span class="grow"></span><button class="btn" value="cancel" formnovalidate>Luk</button>
      ${id ? '<button class="btn" value="produce">Bestil video</button>' : ''}<button class="btn primary" value="save">Gem</button></div>`,
  async (f, action) => {
    if (action === 'delete') { await run(() => api.remove('ideas', id), 'Slettet'); return; }
    const row = { title: f.get('title'), angle: f.get('angle'), hook: f.get('hook'), category: f.get('category'), score: f.get('score') ? Number(f.get('score')) : null, status: f.get('status'), people: lines(f.get('people')), sources: parseSrc(f.get('sources')), notes: f.get('notes') };
    if (id) row.id = id; else row.created_by = 'priess';
    if (action === 'produce') row.status = 'approved';
    const saved = await run(() => api.save('ideas', row), 'Gemt');
    if (!id) await api.log('add_idea', `Ny idé: "${saved.title}"`, 'idea', saved.id);
    if (action === 'produce') {
      const t = await api.save('tasks', { title: `Producér: ${saved.title}`, details: `Lav en video ud fra idé #${saved.id} i idébanken, følg stilreglerne, og læg den som kladde til gennemsyn.`, assignee: 'chatgpt', created_by: 'priess' });
      await api.log('create_task', `Bestilte video til ChatGPT: "${saved.title}"`, 'task', t.id);
      toast(`Bestilt hos ChatGPT · starter ca. kl. ${nextRun()}`);
    }
  });
}

function openTask(id, assignee = 'any') {
  const t = id ? S.tasks.find((x) => x.id === id) : { assignee, status: 'open' };
  if (!t) return;
  modal(`<div class="modal-head"><h2>${id ? esc(t.title) : 'Ny opgave'}</h2>${id ? `<small class="muted">Fra ${who(t.created_by)} · ${esc(ago(t.created_at))}</small>` : ''}</div>
    ${field('Opgave', 'title', t.title, 'text', 'required')}${field('Detaljer', 'details', t.details, 'textarea', 4)}
    <div class="two">${select('Til', 'assignee', { claude: 'Claude', chatgpt: 'ChatGPT', any: 'Begge / den første', priess: 'Mig' }, t.assignee)}${select('Status', 'status', TASK_STATUS, t.status)}</div>
    ${id ? field('Resultat', 'result', t.result, 'textarea', 4) : ''}
    <div class="row end">${id ? '<button class="btn danger" value="delete" formnovalidate>Slet</button>' : ''}<span class="grow"></span><button class="btn" value="cancel" formnovalidate>Luk</button><button class="btn primary" value="save">Gem</button></div>`,
  async (f, action) => {
    if (action === 'delete') { await run(() => api.remove('tasks', id), 'Slettet'); return; }
    const row = { title: f.get('title'), details: f.get('details'), assignee: f.get('assignee'), status: f.get('status') };
    if (id) { row.id = id; row.result = f.get('result'); } else row.created_by = 'priess';
    const saved = await run(() => api.save('tasks', row), 'Gemt');
    if (!id) await api.log('create_task', `Ny opgave til ${saved.assignee === 'any' ? 'begge' : actor(saved.assignee).name}: "${saved.title}"`, 'task', saved.id);
  });
}

function openStats(platform) {
  const st = latestStats()[platform] || {};
  modal(`<h2>${esc(CHANNELS[platform])}: dagens tal</h2>
    <div class="three">${field('Dato', 'day', todayKey(), 'date')}${field('Følgere', 'followers', st.followers ?? '', 'number', 'min="0"')}${field('Visninger i alt', 'views', st.views ?? '', 'number', 'min="0"')}</div>
    <div class="row end"><button class="btn" value="cancel" formnovalidate>Luk</button><button class="btn primary">Gem</button></div>`,
  async (f) => {
    await run(() => api.upsertStats({ platform, day: f.get('day'), followers: f.get('followers') === '' ? null : Number(f.get('followers')), views: f.get('views') === '' ? null : Number(f.get('views')) }), 'Gemt');
  });
}

// ---------- hændelser ----------
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-go],[data-post],[data-idea],[data-task],[data-act],[data-target],[data-stats],[data-copy],[data-to]');
  if (!el || el.closest('dialog')) return;
  const d = el.dataset;
  if (d.go) { if (d.go !== S.tab) S.enter = true; S.tab = d.go; location.hash = d.go; render(); if (d.go === 'beskeder' && !touch()) $('#draft')?.focus(); return; }
  if (d.to) { S.to = d.to; render(); if (!touch()) $('#draft')?.focus(); return; }
  if (d.post) return openPost(Number(d.post));
  if (d.idea) return openIdea(Number(d.idea));
  if (d.task) return openTask(Number(d.task));
  if (d.stats) return openStats(d.stats);
  if (d.copy) { await navigator.clipboard.writeText(d.copy).catch(() => {}); toast('Kopieret'); return; }
  if (d.target) {
    const t = { ...(S.settings.daily_targets || {}) };
    t[d.target] = Math.max(0, Math.min(20, (Number(t[d.target]) || 0) + Number(d.d)));
    S.settings = { ...S.settings, daily_targets: t };
    render();
    await run(() => api.save('settings', { id: 1, daily_targets: t }));
    clearTimeout(openStats.t);
    openStats.t = setTimeout(() => api.log('update_settings', `Dagsmål: ${TARGETS.map((k) => `${PLATFORMS[k].name} ${t[k] || 0}`).join(', ')}`, 'settings', 1), 1500);
    return;
  }
  if (d.act === 'new-idea') return openIdea(null);
  if (d.act === 'note') return openNote();
  if (d.act === 'round') return openRound();
  if (d.act === 'fabrik') return orderFactory(Number(d.id), el);
  if (d.act === 'new-post') return openPost(null);
  if (d.act === 'task') return openTask(null, d.assignee || 'any');
  if (d.act === 'refresh') return refresh(el);
  if (d.act === 'push') return togglePush();
  if (d.act === 'more') return openMore();
  if (d.act === 'logout') { await api.signOut(); location.reload(); }
});

// "Mere"-arket på telefonen: de sider, der ikke er plads til i bunden
function openMore() {
  const d = modal(`<h2>Mere</h2><div class="more-grid">${TABS.filter(([k]) => MORE.includes(k)).map(([k, n, i]) => `<button type="button" class="more-item ${S.tab === k ? 'on' : ''}" data-go="${k}"><i>${i}</i>${n}</button>`).join('')}</div>
    <div class="more-links"><a class="btn project claude" href="${PROJECT_LINKS.claude}" target="_blank" rel="noopener">${ic('claude')} oddblink i Claude</a><a class="btn project chatgpt" href="${PROJECT_LINKS.chatgpt}" target="_blank" rel="noopener">${ic('chatgpt')} oddblink i ChatGPT</a></div>
    <div class="more-foot"><span class="muted small">OddBlink Central</span><button type="button" class="btn small" data-logout>Log ud</button></div>`, () => {});
  d.querySelector('[data-logout]').addEventListener('click', async () => { await api.signOut(); location.reload(); });
  d.classList.add('more-sheet');
  d.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (!b) return;
    d.close();
    if (b.dataset.go !== S.tab) S.enter = true;
    S.tab = b.dataset.go; location.hash = b.dataset.go; render();
  });
}

// ---------- push-notifikationer ----------
const pushReady = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').then(async (reg) => {
  S.push = !!(pushReady && Notification.permission === 'granted' && await reg.pushManager.getSubscription());
  if (S.push && $('.bell')) render();
}).catch(() => {});
const b64ToBytes = (s) => { const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
async function togglePush() {
  if (api.mode === 'demo') return toast('Notifikationer virker kun på den rigtige Central');
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!pushReady) return toast(/iPhone|iPad/.test(navigator.userAgent) && !standalone ? 'På iPhone: tryk Del → Føj til hjemmeskærm, åbn appen derfra og tryk på klokken igen' : 'Denne browser kan ikke vise notifikationer', true);
  const reg = await navigator.serviceWorker.ready;
  const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${await api.token()}` };
  const current = await reg.pushManager.getSubscription();
  try {
    if (current && S.push) {
      await fetch('/api/push', { method: 'DELETE', headers: auth, body: JSON.stringify({ endpoint: current.endpoint }) });
      await current.unsubscribe();
      S.push = false; render(); return toast('Notifikationer er slået fra');
    }
    if (await Notification.requestPermission() !== 'granted') return toast('Du skal tillade notifikationer for OddBlink i indstillingerne', true);
    const { publicKey } = await (await fetch('/api/push')).json();
    const sub = current || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
    const r = await fetch('/api/push', { method: 'POST', headers: auth, body: JSON.stringify({ subscription: sub.toJSON(), device: navigator.userAgent }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Kunne ikke slå notifikationer til');
    S.push = true; render(); toast('Notifikationer er slået til');
  } catch (e) { toast(e.message, true); }
}

async function sendMessage() {
  const body = S.draft.trim();
  if (!body) return;
  S.stickBottom = true;
  const btn = $('#composer .send');
  btn?.classList.add('sending');
  try {
    const saved = await api.save('messages', { sender: 'priess', recipient: S.to, body, read_by: ['priess'] });
    S.draft = '';
    const d = $('#draft'); if (d) { d.value = ''; autoGrow(d); }
    askAgents(saved);
  } catch (e) { toast(e.message, true); }
  finally { btn?.classList.remove('sending'); }
}
// Bed Claude og/eller ChatGPT om at svare live; svarene kommer ind via realtime
async function askAgents(msg) {
  const agents = msg.recipient === 'both' ? ['claude', 'chatgpt'] : [msg.recipient];
  agents.forEach((a) => S.typing.add(a));
  render();
  if (api.mode === 'demo') {
    setTimeout(() => { agents.forEach((a) => { S.typing.delete(a); api.save('messages', { sender: a, recipient: 'priess', body: `(demo) ${actor(a).name} har læst: "${msg.body.slice(0, 60)}"`, reply_to: msg.id, read_by: [a], created_at: new Date().toISOString() }); }); }, 1400);
    return;
  }
  try {
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await api.token()}` }, body: JSON.stringify({ message_id: msg.id }) });
    if (!r.ok) toast((await r.json().catch(() => ({}))).error || `Chatten svarede ${r.status}`, true);
  } catch (e) { toast(e.message, true); }
  finally { agents.forEach((a) => S.typing.delete(a)); render(); }
}
document.addEventListener('input', (e) => { if (e.target.id === 'draft') { S.draft = e.target.value; autoGrow(e.target); } });
document.addEventListener('keydown', (e) => { if (e.target.id === 'draft' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); } });

document.addEventListener('submit', async (e) => {
  if (e.target.id === 'composer') { e.preventDefault(); return sendMessage(); }
  if (e.target.id !== 'strategy-form') return;
  e.preventDefault();
  const f = new FormData(e.target);
  const goals = Object.fromEntries(Object.keys(CHANNELS).map((k) => [k, Number(f.get(`goal_${k}`)) || 0]));
  await run(() => api.save('settings', { id: 1, goals, strategy: f.get('strategy'), style_rules: f.get('style_rules') }), 'Gemt');
  await api.log('update_settings', 'Opdaterede mål, strategi og stilregler', 'settings', 1);
});

window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (t === 'ide') { history.replaceState(null, '', `#${S.tab}`); return openNote(); } if (t && t !== S.tab && VIEWS[t]) { S.tab = t; S.enter = true; render(); } });
window.addEventListener('resize', () => placeIndicator());

// Realtime: læg ændringen ind, markér den som ny et øjeblik, og tegn siden igen (ikke mens en dialog er åben)
function onChange(table, type, row, old) {
  const key = { posts: 'posts', ideas: 'ideas', tasks: 'tasks', activity: 'activity', channel_stats: 'stats', messages: 'messages' }[table];
  if (table === 'settings') { if (row?.id === 1) S.settings = row; }
  else if (key === 'stats') {
    const i = S.stats.findIndex((r) => r.platform === row.platform && r.day === row.day);
    if (i >= 0) S.stats[i] = row; else S.stats.push(row);
  } else if (key) {
    const list = S[key];
    const id = row?.id ?? old?.id;
    const i = list.findIndex((r) => r.id === id);
    if (type === 'DELETE') { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = row; else list.unshift(row);
    if (type === 'INSERT') {
      S.fresh.add(`${table}:${id}`);
      setTimeout(() => { S.fresh.delete(`${table}:${id}`); }, 8000);
      if (table === 'activity' && row.actor !== 'priess') toast(`${actor(row.actor).name}: ${row.summary}`);
      if (table === 'messages' && row.sender !== 'priess') { S.typing.delete(row.sender); if (S.tab !== 'beskeder') toast(`${actor(row.sender).name} har svaret dig`); }
    }
  }
  clearTimeout(onChange.t);
  onChange.t = setTimeout(() => { if (!document.querySelector('dialog[open]')) render(); }, 150);
}

// ---------- login og start ----------
function loginView(err = '') {
  $('#app').innerHTML = `<main class="center"><div class="glass auth-card">
    <div class="brand"><img src="assets/logo-192.png" class="logo" alt="" width="40" height="40"><span>ODD<b>BLINK</b></span></div>
    <h1>Central</h1><form id="login" class="stack">
    <input name="email" type="email" placeholder="Email" autocomplete="username" required>
    <input name="password" type="password" placeholder="Adgangskode" autocomplete="current-password" required>
    ${err ? `<p class="error">${esc(err)}</p>` : ''}<button class="btn primary">Log ind</button></form></div></main>`;
  $('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try { await api.signIn(f.get('email'), f.get('password')); await start(); } catch (x) { loginView(x.message); }
  });
}

function passwordView() {
  $('#app').innerHTML = `<main class="center"><div class="glass auth-card"><h1>Vælg adgangskode</h1>
    <form id="pw" class="stack"><input name="pw" type="password" minlength="8" placeholder="Mindst 8 tegn" autocomplete="new-password" required><button class="btn primary">Gem</button></form></div></main>`;
  $('#pw').addEventListener('submit', async (e) => {
    e.preventDefault();
    await run(() => api.setPassword(new FormData(e.target).get('pw')), 'Gemt');
    history.replaceState(null, '', location.pathname);
    await start();
  });
}

async function start() {
  try {
    Object.assign(S, await api.loadAll());
  } catch (e) {
    $('#app').innerHTML = `<main class="center"><div class="glass auth-card"><h1>Noget gik galt</h1><p class="error">${esc(e.message)}</p></div></main>`;
    return;
  }
  api.subscribe(onChange);
  render();
  if (WANT_NOTE) { history.replaceState(null, '', '#overblik'); openNote(); }
  setInterval(() => { if (!document.querySelector('dialog[open]') && document.visibilityState === 'visible') render(); }, 60000); // "x min. siden"
}

// Åbningsanimationen med fuglen: vis den mindst ét gennemløb, og glid så ud til appen
const splashStart = performance.now();
function hideSplash() {
  const el = $('#splash');
  if (!el) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const quick = sessionStorage.getItem('ob-quick'); sessionStorage.removeItem('ob-quick');
  const wait = reduce || quick ? 0 : Math.max(0, 1500 - (performance.now() - splashStart));
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), reduce || quick ? 0 : 750);
  }, wait);
}

(async () => {
  const invite = /type=(invite|recovery)/.test(location.hash);
  api = await makeBackend();
  const session = await api.session();
  hideSplash();
  if (!session) return loginView();
  if (invite) return passwordView();
  mountWorkshop(workshopState);
  if (/access_token/.test(location.hash)) history.replaceState(null, '', location.pathname);
  return start();
})();

// Lyset, der følger musen hen over glasset (som Apples liquid glass)
let litEl = null; let raf = 0; let lastEv = null;
document.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  lastEv = e;
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    const el = lastEv.target.closest?.('.glass');
    if (litEl && litEl !== el) { litEl.classList.remove('lit'); if (litEl.classList.contains('hero')) litEl.style.transform = ''; }
    litEl = el;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = lastEv.clientX - r.left; const y = lastEv.clientY - r.top;
    el.style.setProperty('--mx', `${x}px`); el.style.setProperty('--my', `${y}px`);
    el.classList.add('lit');
    if (el.classList.contains('hero') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const rx = ((y / r.height) - .5) * -3; const ry = ((x / r.width) - .5) * 4;
      el.style.transform = `perspective(1200px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      el.style.setProperty('--px', `${(((x / r.width) - .5) * -14).toFixed(1)}px`);
      el.style.setProperty('--py', `${(((y / r.height) - .5) * -10).toFixed(1)}px`);
    }
  });
}, { passive: true });
document.addEventListener('pointerleave', () => { if (litEl) { litEl.classList.remove('lit'); if (litEl.classList.contains('hero')) litEl.style.transform = ''; litEl = null; } });

// Som en app på telefonen: ingen knib-zoom (iOS Safari ignorerer user-scalable=no)
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

// Telefon: appen fylder præcis den synlige skærm, også når tastaturet er oppe (ingen hop eller glid)
if (window.visualViewport) {
  const fit = () => {
    const vv = window.visualViewport;
    document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    document.body.classList.toggle('kb', window.innerHeight - vv.height > 140);
    if (phone()) window.scrollTo(0, 0);
    const t = $('#thread'); if (t && document.activeElement?.id === 'draft') t.scrollTop = t.scrollHeight;
  };
  visualViewport.addEventListener('resize', fit);
  visualViewport.addEventListener('scroll', () => { if (phone()) window.scrollTo(0, 0); });
  fit();
}
