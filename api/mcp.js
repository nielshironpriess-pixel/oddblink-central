// MCP-server (Streamable HTTP, uden sessioner): Claude og ChatGPT forbinder sig til /mcp med OAuth
// og får de samme værktøjer til at læse og ændre OddBlink Central. Alt, de ændrer, skrives i agent-loggen.
import { waitUntil } from '@vercel/functions';
import { db, body, bearer, baseUrl, cors, sha256, clip, today, actorOf, signedUpload, randomToken, importMedia, driveId } from './_lib.js';
import { notify, postNotice, statsNotices, who } from './_push.js';
import { syncAll } from './_platforms.js';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const PLATFORMS = ['youtube_shorts', 'tiktok', 'instagram_feed', 'instagram_reel', 'instagram_story', 'youtube_long'];
const POST_STATUS = ['draft', 'review', 'approved', 'scheduled', 'published', 'rejected'];
const IDEA_STATUS = ['new', 'approved', 'in_production', 'used', 'rejected'];
const TASK_STATUS = ['open', 'in_progress', 'done', 'blocked'];
const ASSIGNEES = ['claude', 'chatgpt', 'any', 'priess'];

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const int = (description, extra = {}) => ({ type: 'integer', description, ...extra });
const list = (description) => ({ type: 'array', items: { type: 'string' }, description });
const sources = { type: 'array', description: 'Kilder: [{"title":"...","url":"https://..."}]', items: { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' } } } };

const POST_FIELDS = {
  platform: str('Platform', { enum: PLATFORMS }),
  status: str('draft = kladde, review = klar til gennemsyn, approved = godkendt af priess, scheduled = planlagt på platformen, published = udgivet, rejected = droppet', { enum: POST_STATUS }),
  title: str('Titel/overskrift (engelsk)'),
  hook: str('De første 1-2 sekunder: åbningslinjen'),
  script: str('Hele manuskriptet til fortællerstemmen'),
  caption: str('Beskrivelse/caption til platformen'),
  hashtags: list('3-5 hashtags uden #'),
  people: list('Ægte personer, steder eller ting, der skal vises billeder af'),
  sources,
  media_url: str('Link til videofil eller billede'),
  post_url: str('Link til opslaget på platformen, når det er udgivet'),
  scheduled_at: str('Planlagt udgivelse, ISO 8601 med tidszone, fx 2026-12-21T13:00:00+01:00'),
  published_at: str('Udgivet, ISO 8601'),
  views: int('Visninger'), likes: int('Likes'), comments: int('Kommentarer'), shares: int('Delinger'),
  notes: str('Interne noter'),
  review: str('Kvalitetskontrol: faktatjek og rettelser'),
  idea_id: int('Idéen opslaget bygger på'),
};
const IDEA_FIELDS = {
  title: str('Arbejdstitel'),
  angle: str('Historien kort: hvad er det overraskende, og hvorfor vil folk dele den'),
  hook: str('Forslag til åbningslinje med et konkret tal/beløb'),
  category: str('Fx money, brands, tech, popculture, sport, music, science'),
  people: list('Ægte personer/steder/ting, der skal vises'),
  sources,
  score: int('Vurdering 1-10 af potentialet', { minimum: 1, maximum: 10 }),
  status: str('Status', { enum: IDEA_STATUS }),
  notes: str('Noter'),
};

export const TOOLS = [
  { name: 'get_briefing', title: 'Dagens overblik', readOnly: true,
    description: 'Start her. Giver strategi, stilregler, dagsmål, dagens og morgendagens udgivelser, kladder til gennemsyn, åbne opgaver til dig, seneste kanaltal og de seneste handlinger i agent-loggen.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'list_posts', title: 'Find opslag', readOnly: true,
    description: 'List opslag (kladder, planlagte, udgivne). Filtrér på status, platform og periode.',
    inputSchema: { type: 'object', properties: { status: str('Status', { enum: POST_STATUS }), platform: str('Platform', { enum: PLATFORMS }), from: str('Fra dato YYYY-MM-DD (planlagt tidspunkt)'), to: str('Til dato YYYY-MM-DD'), search: str('Søg i titel'), limit: int('Maks antal (standard 30)') } } },
  { name: 'get_post', title: 'Hent opslag', readOnly: true, description: 'Hent ét opslag med manuskript, kilder og tal.',
    inputSchema: { type: 'object', properties: { id: int('Opslagets id') }, required: ['id'] } },
  { name: 'create_post', title: 'Opret opslag', description: 'Opret en kladde eller et planlagt opslag.',
    inputSchema: { type: 'object', properties: POST_FIELDS, required: ['platform', 'title'] } },
  { name: 'update_post', title: 'Opdatér opslag', description: 'Ret et opslag: manuskript, status, tidspunkt, link eller tal. Kun de felter, du sender, ændres. Sæt aldrig status til approved; det gør priess selv. Status scheduled kræver, at priess har godkendt opslaget, og at videoen/billedet ligger i Centralen.',
    inputSchema: { type: 'object', properties: { id: int('Opslagets id'), ...POST_FIELDS }, required: ['id'] } },
  { name: 'list_ideas', title: 'Se idébanken', readOnly: true, description: 'List idéer i idébanken.',
    inputSchema: { type: 'object', properties: { status: str('Status', { enum: IDEA_STATUS }), search: str('Søg i titel'), limit: int('Maks antal (standard 30)') } } },
  { name: 'add_idea', title: 'Læg idé i idébanken', description: 'Tilføj en ny, kildetjekket historie til idébanken. Tjek list_ideas først, så den ikke findes i forvejen.',
    inputSchema: { type: 'object', properties: IDEA_FIELDS, required: ['title', 'angle'] } },
  { name: 'update_idea', title: 'Opdatér idé', description: 'Ret en idé eller dens status.',
    inputSchema: { type: 'object', properties: { id: int('Idéens id'), ...IDEA_FIELDS }, required: ['id'] } },
  { name: 'record_stats', title: 'Gem kanaltal', description: 'Gem følgere og samlede visninger pr. kanal for en dag (standard i dag).',
    inputSchema: { type: 'object', properties: { entries: { type: 'array', items: { type: 'object', properties: { platform: str('Kanal', { enum: ['youtube', 'tiktok', 'instagram'] }), day: str('YYYY-MM-DD'), followers: int('Følgere/abonnenter'), views: int('Samlede visninger') }, required: ['platform'] } } }, required: ['entries'] } },
  { name: 'sync_stats', title: 'Hent tal fra platformene', description: 'Hent følgere og visninger direkte fra YouTube, Instagram og TikTok via deres officielle API (kun de platforme, priess har forbundet under Statistik). Opdaterer kanaltal og visninger/likes/kommentarer/delinger på udgivne opslag med link. Kald den ved hver kørsel i stedet for at taste tal ind manuelt.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'list_tasks', title: 'Se opgaver', readOnly: true, description: 'Opgaver fra priess eller den anden agent. Standard: åbne opgaver til dig eller til "any".',
    inputSchema: { type: 'object', properties: { assignee: str('Hvem', { enum: ASSIGNEES }), status: str('Status', { enum: TASK_STATUS }), limit: int('Maks antal') } } },
  { name: 'create_task', title: 'Opret opgave', description: 'Giv en opgave til den anden agent eller til priess (fx "godkend disse 3 kladder").',
    inputSchema: { type: 'object', properties: { title: str('Kort titel'), details: str('Hvad skal gøres'), assignee: str('Hvem', { enum: ASSIGNEES }) }, required: ['title', 'assignee'] } },
  { name: 'update_task', title: 'Opdatér opgave', description: 'Tag en opgave (in_progress), meld den færdig (done, med result) eller blokeret (blocked, med result: hvad gik galt). Blokeret sender en notifikation til priess.',
    inputSchema: { type: 'object', properties: { id: int('Opgavens id'), status: str('Status', { enum: TASK_STATUS }), result: str('Hvad blev gjort / hvad mangler') }, required: ['id'] } },
  { name: 'log_activity', title: 'Skriv i agent-loggen', description: 'Skriv en kort linje i agent-loggen om noget, du har gjort uden for Centralen (fx "uploadede Pepsi-videoen til YouTube"). Gik noget galt (upload fejlede, planlagt opgave kunne ikke køre osv.), så brug action "fejl": så får priess en notifikation på telefonen.',
    inputSchema: { type: 'object', properties: { summary: str('Hvad blev gjort'), action: str('Kort handlingsnavn, fx research, upload, review') }, required: ['summary'] } },
  { name: 'update_settings', title: 'Opdatér strategi og dagsmål', description: 'Ret dagsmål, strategi eller stilregler. Brug kun, når priess har bedt om det.',
    inputSchema: { type: 'object', properties: { daily_targets: { type: 'object', description: '{"youtube_shorts":4,"tiktok":4,"instagram_feed":4,"youtube_long":0}' }, goals: { type: 'object', description: '{"youtube":1000,"tiktok":1000,"instagram":1000}' }, strategy: str('Strategien'), style_rules: str('Stilreglerne') } } },
  { name: 'list_messages', title: 'Læs beskeder', readOnly: false,
    description: 'Læs beskeder fra priess (og den anden agent) til dig. Standard: kun ulæste; de markeres som læst. Svar med send_message.',
    inputSchema: { type: 'object', properties: { include_read: { type: 'boolean', description: 'Tag også læste beskeder med (seneste samtale)' }, limit: int('Maks antal (standard 30)') } } },
  { name: 'get_upload_link', title: 'Få et upload-link til en video eller et billede', description: 'Lav et link, du kan uploade en færdig fil til (video mp4/mov ELLER billede jpg/png til karruseller), så priess kan se den direkte i opslaget i Centralen og godkende den. Upload filen med HTTP PUT til upload_url, fx: curl -X PUT -H "Content-Type: video/mp4" --data-binary @video.mp4 "<upload_url>" eller curl -X PUT -H "Content-Type: image/jpeg" --data-binary @01.jpg "<upload_url>". Når post_id er givet: en video ERSTATTER media_url; et billede (jpg/png) LÆGGES TIL som en ny linje i media_url. Til en karrusel: kald get_upload_link én gang pr. billede i rækkefølge (01, 02, …, Follow sidst) med samme post_id, så bygger Centralen selv listen. Sæt reset: true på det første billede for at starte en ny liste. Kan du ikke uploade selv, så læg i stedet et offentligt link (fx Google Drive, delt med "alle med linket") i media_url med update_post.',
    inputSchema: { type: 'object', properties: { post_id: int('Opslaget, filen hører til'), filename: str('Filnavn, fx airbnb-short.mp4 eller bucks-01.jpg'), reset: { type: 'boolean', description: 'Kun billeder: tøm media_url først (brug på karrusellens første billede)' } }, required: ['filename'] } },
  { name: 'get_pipeline', title: 'Se pipelinen (2 dage frem)', readOnly: true, description: 'Vis i dag, i morgen og i overmorgen: hvilke af de fire faste formater (Instagram-opslag, Instagram-reel, TikTok, YouTube Short) der er dækket, og hvor der er huller eller mangler video.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'import_media', title: 'Hent video ind i Centralen', description: 'Hent videoen/billedet fra et link (fx Google Drev) ind i Centralen, så priess kan afspille den direkte i opslaget. Sker automatisk, når media_url er et Drev-link; brug dette til at prøve igen. Drev-filen eller -mappen skal være delt som "Alle med linket kan se".',
    inputSchema: { type: 'object', properties: { post_id: int('Opslaget'), url: str('Link (standard: opslagets media_url)') }, required: ['post_id'] } },
  { name: 'send_message', title: 'Send besked', description: 'Skriv til priess i Centralens beskeder, eller til den anden agent. Skriver du til den anden agent, svarer den live inden for et par minutter (med adgang til de samme data), så I kan løse problemer sammen: spørg, giv besked om hvad du har gjort, eller bed om hjælp. Hent svaret med list_messages. Brug reply_to med id på den besked, du svarer på.',
    inputSchema: { type: 'object', properties: { body: str('Beskeden'), to: str('Modtager (standard priess)', { enum: ['priess', 'claude', 'chatgpt'] }), reply_to: int('Id på beskeden, du svarer på') }, required: ['body'] } },
];

// ---------- hjælpere ----------
const pick = (args, fields) => {
  const out = {};
  for (const [k, schema] of Object.entries(fields)) {
    if (args[k] === undefined) continue;
    const v = args[k];
    if (schema.enum && !schema.enum.includes(v)) throw new Error(`${k} skal være en af: ${schema.enum.join(', ')}`);
    if (schema.type === 'integer') out[k] = v === null ? null : Math.trunc(Number(v));
    else if (schema.type === 'array' && schema.items?.type === 'string') out[k] = [].concat(v || []).map((x) => clip(String(x).replace(/^#/, ''), 120)).slice(0, 30);
    else if (schema.type === 'array') out[k] = [].concat(v || []).slice(0, 20).map((s) => ({ title: clip(s?.title, 300), url: /^https?:\/\//.test(String(s?.url || '')) ? clip(s.url, 1000) : '' }));
    else if (k === 'scheduled_at' || k === 'published_at') {
      if (v === null || v === '') { out[k] = null; continue; }
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw new Error(`${k} er ikke et gyldigt tidspunkt`);
      out[k] = d.toISOString();
    } else out[k] = clip(v, 20000);
  }
  return out;
};
const limitOf = (n, def = 30) => Math.min(Math.max(Number(n) || def, 1), 100);
const like = (s) => encodeURIComponent(`*${String(s).replace(/[*,()]/g, ' ')}*`);
const dkDay = (offset = 0) => {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
// Midnat dansk tid som ISO (vinter +01:00, sommer +02:00)
const dkMidnight = (day) => {
  const probe = new Date(`${day}T12:00:00Z`);
  const offset = probe.toLocaleString('en-US', { timeZone: 'Europe/Copenhagen', timeZoneName: 'shortOffset' }).match(/GMT([+-]\d+)/)?.[1] || '+1';
  const h = Number(offset);
  return new Date(Date.parse(`${day}T00:00:00Z`) - h * 3600 * 1000).toISOString();
};
const POST_LIST = 'id,platform,status,title,hook,scheduled_at,published_at,views,likes,shares,post_url,updated_by,updated_at,autopost,publish_state';

// Beskeder til agenten: fra andre end den selv, til den selv eller til begge
async function inbox(q, actor, limit = 30) {
  const rows = await q.get(`messages?recipient=in.(${actor},both)&order=created_at.desc&limit=${limit}&select=*`);
  return (rows || []).filter((m) => m.sender !== actor).reverse();
}

async function log(q, actor, action, summary, refType = null, refId = null) {
  await q.insert('activity', { actor, action: clip(action, 60), summary: clip(summary, 2000), ref_type: refType, ref_id: refId }).catch((e) => console.error('log', e));
}

// Et ChatGPT-bibliotekslink kræver login og kan ikke afspilles i Centralen: brug get_upload_link i stedet
function checkMedia(row) {
  if (row.media_url && /^https?:\/\/([\w-]+\.)?(chatgpt\.com|openai\.com|oaiusercontent\.com)\//i.test(row.media_url)) {
    throw new Error('media_url må ikke være et ChatGPT-link (det kræver login og kan ikke afspilles i Centralen). Upload selve videofilen med get_upload_link, eller brug et offentligt link (Google Drive delt med alle med linket, YouTube). Skriv Library-filnavnet i notes, hvis det ikke kan lade sig gøre.');
  }
}

// Intet går ud, uden at priess har set det: "scheduled" kræver godkendelse og en video/et billede
function checkSchedule(row, before) {
  if (row.status !== 'scheduled' || before?.status === 'scheduled') return;
  if (before?.status !== 'approved') throw new Error('Et opslag kan kun planlægges, når priess har godkendt det. Sæt det til review, så priess kan se det i Centralen og godkende det.');
  if (!(row.media_url ?? before?.media_url)) throw new Error('Opslaget har ingen video eller billede i Centralen. Upload den med get_upload_link, før det planlægges.');
}

// Et Drev-link på et opslag hentes automatisk ind i Centralen, så videoen kan afspilles direkte (også på telefonen)
async function pullMedia(q, p, actor) {
  const from = p.media_url;
  try {
    const m = await importMedia(from, `${today()}/post-${p.id}-${randomToken(6)}`);
    await q.patch(`posts?id=eq.${p.id}`, { media_url: m.public_url, notes: clip(`${p.notes ? `${p.notes}\n` : ''}Original: ${from}`, 20000), updated_at: new Date().toISOString() });
    await log(q, actor, 'import_media', `Hentede videoen til "${p.title}" ind i Centralen (${Math.round(m.bytes / 1e5) / 10} MB)`, 'post', p.id);
    return { imported: true, media_url: m.public_url };
  } catch (e) {
    await log(q, actor, 'import_media', `Kunne ikke hente videoen til "${p.title}": ${e.message}`, 'post', p.id);
    return { imported: false, error: e.message };
  }
}
const autoPull = (q, p, actor) => { if (p?.media_url && driveId(p.media_url)) waitUntil(pullMedia(q, p, actor)); };

// Pipelinen: priess vil altid være 2 dage frem med mindst ét Instagram-opslag, én Instagram-reel, én TikTok og én YouTube Short pr. dag
export const PIPELINE = ['instagram_feed', 'instagram_reel', 'tiktok', 'youtube_shorts'];
export const PIPELINE_RULE = 'Vi skal altid være 2 dage frem: i dag, i morgen og i overmorgen skal hver nå dagsmålet for instagram_feed, instagram_reel, tiktok og youtube_shorts (mindst 1). Opdeling fra 22/12 (priess): tænk i HISTORIER. 4 historier om dagen: hver historie bliver til én video på youtube_shorts, tiktok og instagram_reel PLUS sit eget instagram_feed-opslag (karrusel) om samme historie. Claude skriver hver historie (én kladde pr. platform med samme titel, kilder og Commons-fotos) og giver ChatGPT én opgave pr. historie: "Producér: <titel> (opslag #id …)". ChatGPT laver én video til alle tre videoplatforme og én karrusel, uploader dem direkte i Centralen (get_upload_link) og sætter status review. Lav ikke versioner i Drev uden at opdatere Centralen. Videofabrikken på GitHub (#fabrik) bruges kun, når priess har godkendt dens kvalitet. priess godkender én gang pr. historie. CENTRALEN POSTER SELV (fra 22/12): opslag med autopost=true sender Centralen selv til platformen på det planlagte tidspunkt, når priess har godkendt dem. Dem må ChatGPT ALDRIG uploade, planlægge eller aktivere i vidIQ/Studio/TikTok (så bliver der dubletter). publish_state viser status: uploading, done, private (YouTube har låst den som privat indtil audit), inbox (ligger i TikTok-indbakken), error (se publish_error; meld det til priess). KARRUSELLER (fra 23/12): på instagram_feed skal media_url være JPG-filerne selv, uploadet i Centralen med get_upload_link, én URL pr. linje i rækkefølge (Follow sidst). Læg ALDRIG preview-MP4 i media_url på feed-opslag (Centralen kan ellers poste videoen i stedet for billederne); en preview-MP4 må kun nævnes i notes.';
async function pipeline(q, settings) {
  const t = settings?.daily_targets || {};
  const from = dkMidnight(dkDay(0)); const to = dkMidnight(dkDay(3));
  const posts = (await q.get(`posts?scheduled_at=gte.${from}&scheduled_at=lt.${to}&status=neq.rejected&select=id,title,platform,status,scheduled_at,media_url`)) || [];
  const dayOf = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Copenhagen' });
  const days = [0, 1, 2].map((i) => {
    const day = dkDay(i);
    const slots = PIPELINE.map((platform) => {
      const list = posts.filter((p) => p.platform === platform && dayOf(p.scheduled_at) === day);
      const need = Math.max(1, Math.trunc(Number(t[platform]) || 0));
      return { platform, need, have: list.length, missing: Math.max(0, need - list.length), posts: list.map(({ id, title, status, media_url }) => ({ id, title, status, has_media: !!media_url })) };
    });
    return { day, slots };
  });
  const gaps = days.flatMap((d) => d.slots.filter((x) => x.missing).map((x) => ({ day: d.day, platform: x.platform, missing: x.missing })));
  const unmade = days.flatMap((d) => d.slots.flatMap((x) => x.posts.filter((p) => !p.has_media).map((p) => ({ day: d.day, platform: x.platform, ...p }))));
  return { rule: PIPELINE_RULE, days, gaps, posts_without_media: unmade };
}

// ---------- værktøjerne ----------
export const HANDLERS = {
  async get_briefing(q, a, actor) {
    const t0 = dkMidnight(dkDay(0));
    const t2 = dkMidnight(dkDay(2));
    const [settings, upcoming, review, tasks, stats, activity, ideas] = await Promise.all([
      q.one('settings?id=eq.1&select=*'),
      q.get(`posts?scheduled_at=gte.${t0}&scheduled_at=lt.${t2}&order=scheduled_at.asc&select=${POST_LIST}`),
      q.get(`posts?status=in.(draft,review)&order=updated_at.desc&limit=20&select=${POST_LIST}`),
      q.get(`tasks?status=in.(open,in_progress)&assignee=in.(${actor},any)&order=created_at.asc&limit=20&select=*`),
      q.get('channel_stats?order=day.desc&limit=9&select=*'),
      q.get('activity?order=created_at.desc&limit=20&select=actor,action,summary,created_at'),
      q.get('ideas?status=in.(new,approved)&order=created_at.desc&limit=15&select=id,title,hook,score,status,created_by'),
    ]);
    const unread = (await inbox(q, actor)).filter((m) => !(m.read_by || []).includes(actor));
    const pipe = await pipeline(q, settings);
    return { you_are: actor, unread_messages: unread.map(({ read_by, ...m }) => m), unread_note: unread.length ? 'Du har ulæste beskeder. Læs dem med list_messages og svar med send_message.' : undefined, today_copenhagen: today(), pipeline: pipe, pipeline_note: pipe.gaps.length ? `Der er ${pipe.gaps.length} huller i de næste 2 dage. Se pipeline.rule for, hvem der gør hvad.` : 'Pipelinen er fuld de næste 2 dage.', settings, today_and_tomorrow: upcoming, drafts_to_review: review, your_open_tasks: tasks, latest_channel_stats: stats, fresh_ideas: ideas, recent_activity: activity };
  },

  async get_pipeline(q) {
    return pipeline(q, await q.one('settings?id=eq.1&select=daily_targets'));
  },

  async list_posts(q, a) {
    const f = [];
    if (a.status) f.push(`status=eq.${encodeURIComponent(a.status)}`);
    if (a.platform) f.push(`platform=eq.${encodeURIComponent(a.platform)}`);
    if (a.from) f.push(`scheduled_at=gte.${dkMidnight(String(a.from).slice(0, 10))}`);
    if (a.to) { const d = new Date(`${String(a.to).slice(0, 10)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); f.push(`scheduled_at=lt.${dkMidnight(d.toISOString().slice(0, 10))}`); }
    if (a.search) f.push(`title=ilike.${like(a.search)}`);
    return q.get(`posts?${f.join('&')}${f.length ? '&' : ''}order=scheduled_at.desc.nullsfirst,updated_at.desc&limit=${limitOf(a.limit)}&select=${POST_LIST}`);
  },

  async get_post(q, a) {
    const p = await q.one(`posts?id=eq.${Math.trunc(a.id)}&select=*`);
    if (!p) throw new Error('Opslaget findes ikke');
    return p;
  },

  async create_post(q, a, actor) {
    const row = pick(a, POST_FIELDS);
    if (row.status === 'approved') row.status = 'review';
    if (row.status === 'scheduled') row.status = 'review';
    checkMedia(row);
    const p = await q.insert('posts', { ...row, created_by: actor, updated_by: actor });
    await log(q, actor, 'create_post', `Oprettede ${p.platform}-opslag "${p.title}" (${p.status})`, 'post', p.id);
    autoPull(q, p, actor);
    const n = postNotice(p, null, actor); if (n) await notify(q, n);
    return p;
  },

  async update_post(q, a, actor) {
    const row = pick(a, POST_FIELDS);
    if (row.status === 'approved') throw new Error('Kun priess kan godkende et opslag. Sæt det til review i stedet.');
    checkMedia(row);
    const prev = row.status || row.media_url != null ? await q.one(`posts?id=eq.${Math.trunc(a.id)}&select=status,media_url,autopost,publish_state`) : undefined;
    checkSchedule(row, prev);
    // Ny fil på et godkendt opslag, som Centralen selv skal poste: priess skal se og godkende den nye fil først
    if (row.media_url != null && prev?.autopost && prev.status === 'approved' && row.media_url !== prev.media_url) {
      if (prev.publish_state === 'uploading') throw new Error('Centralen er ved at uploade opslaget lige nu. Prøv igen om et par minutter.');
      Object.assign(row, { status: 'review', autopost: false });
    }
    const before = prev?.status;
    const p = await q.patch(`posts?id=eq.${Math.trunc(a.id)}`, { ...row, updated_by: actor, updated_at: new Date().toISOString() });
    if (!p) throw new Error('Opslaget findes ikke');
    await log(q, actor, 'update_post', `Opdaterede "${p.title}": ${Object.keys(row).join(', ')}${row.status ? ` → ${row.status}` : ''}`, 'post', p.id);
    if (row.status) { const n = postNotice(p, before, actor); if (n) await notify(q, n); }
    if (row.media_url) autoPull(q, p, actor);
    return p;
  },

  async list_ideas(q, a) {
    const f = [];
    if (a.status) f.push(`status=eq.${encodeURIComponent(a.status)}`);
    if (a.search) f.push(`title=ilike.${like(a.search)}`);
    return q.get(`ideas?${f.join('&')}${f.length ? '&' : ''}order=created_at.desc&limit=${limitOf(a.limit)}&select=*`);
  },

  async add_idea(q, a, actor) {
    const row = pick(a, IDEA_FIELDS);
    const i = await q.insert('ideas', { ...row, created_by: actor });
    await log(q, actor, 'add_idea', `Ny idé: "${i.title}"${i.score ? ` (${i.score}/10)` : ''}`, 'idea', i.id);
    return i;
  },

  async update_idea(q, a, actor) {
    const row = pick(a, IDEA_FIELDS);
    const i = await q.patch(`ideas?id=eq.${Math.trunc(a.id)}`, { ...row, updated_at: new Date().toISOString() });
    if (!i) throw new Error('Idéen findes ikke');
    await log(q, actor, 'update_idea', `Opdaterede idé "${i.title}"${row.status ? ` → ${row.status}` : ''}`, 'idea', i.id);
    return i;
  },

  async record_stats(q, a, actor) {
    const rows = [].concat(a.entries || []).slice(0, 20).map((e) => {
      if (!['youtube', 'tiktok', 'instagram'].includes(e.platform)) throw new Error('platform skal være youtube, tiktok eller instagram');
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(e.day || '')) ? e.day : today();
      const r = { platform: e.platform, day, updated_by: actor, updated_at: new Date().toISOString() };
      if (e.followers != null) r.followers = Math.trunc(e.followers);
      if (e.views != null) r.views = Math.trunc(e.views);
      return r;
    });
    const prevMax = {};
    await Promise.all([...new Set(rows.filter((r) => r.followers != null).map((r) => r.platform))].map(async (pl) => {
      prevMax[pl] = (await q.one(`channel_stats?platform=eq.${pl}&followers=not.is.null&order=followers.desc&limit=1&select=followers`))?.followers ?? 0;
    }));
    const out = await q.upsert('channel_stats', rows, 'platform,day');
    const goals = (await q.one('settings?id=eq.1&select=goals').catch(() => null))?.goals || {};
    for (const n of statsNotices(rows, prevMax, goals)) await notify(q, n);
    await log(q, actor, 'record_stats', rows.map((r) => `${r.platform}: ${r.followers ?? '–'} følgere, ${r.views ?? '–'} visninger`).join(' · '), 'stats', null);
    return out;
  },

  async sync_stats(q, a, actor) {
    const r = await syncAll(q);
    await log(q, actor, 'sync_stats', Object.entries(r).map(([k, v]) => `${k}: ${!v.connected ? 'ikke forbundet' : v.error ? 'fejl' : `${v.followers} følgere, ${v.posts_updated} opslag`}`).join(' · '), 'stats', null);
    return r;
  },

  async list_tasks(q, a, actor) {
    const who = a.assignee ? encodeURIComponent(a.assignee) : `${actor},any`;
    const st = a.status ? encodeURIComponent(a.status) : 'open,in_progress';
    return q.get(`tasks?assignee=in.(${who})&status=in.(${st})&order=created_at.asc&limit=${limitOf(a.limit)}&select=*`);
  },

  async create_task(q, a, actor) {
    if (!ASSIGNEES.includes(a.assignee)) throw new Error(`assignee skal være en af: ${ASSIGNEES.join(', ')}`);
    const t = await q.insert('tasks', { title: clip(a.title, 300), details: clip(a.details, 5000), assignee: a.assignee, created_by: actor });
    await log(q, actor, 'create_task', `Ny opgave til ${t.assignee}: "${t.title}"`, 'task', t.id);
    return t;
  },

  async update_task(q, a, actor) {
    const row = { updated_at: new Date().toISOString() };
    if (a.status) { if (!TASK_STATUS.includes(a.status)) throw new Error('Ugyldig status'); row.status = a.status; }
    if (a.result != null) row.result = clip(a.result, 10000);
    const t = await q.patch(`tasks?id=eq.${Math.trunc(a.id)}`, row);
    if (!t) throw new Error('Opgaven findes ikke');
    await log(q, actor, 'update_task', `Opgave "${t.title}" → ${t.status}${a.result ? `: ${clip(a.result, 200)}` : ''}`, 'task', t.id);
    if (row.status === 'blocked') await notify(q, { title: `⚠️ ${who(actor)} sidder fast`, body: `"${t.title}"${a.result ? `: ${clip(a.result, 200)}` : ''}`, url: '/#agenter', tag: `task-${t.id}` });
    return t;
  },

  async log_activity(q, a, actor) {
    await log(q, actor, a.action || 'note', a.summary);
    if (/fejl|error|fail|problem|galt/i.test(String(a.action || ''))) await notify(q, { title: `⚠️ Noget gik galt (${who(actor)})`, body: clip(a.summary, 250), url: '/#agenter' });
    return { ok: true };
  },

  async list_messages(q, a, actor) {
    const all = await inbox(q, actor, limitOf(a.limit, 30));
    const unread = all.filter((m) => !(m.read_by || []).includes(actor));
    for (const m of unread) await q.patch(`messages?id=eq.${m.id}`, { read_by: [...(m.read_by || []), actor] }).catch(() => {});
    const shown = a.include_read ? all : unread;
    return { messages: shown.map(({ read_by, ...m }) => m), unread: unread.length };
  },

  async get_upload_link(q, a, actor) {
    const ext = (String(a.filename || '').match(/\.(mp4|mov|m4v|webm|jpg|jpeg|png)$/i)?.[1] || 'mp4').toLowerCase();
    const isImage = /^(jpg|jpeg|png)$/.test(ext);
    const path = `${today()}/${a.post_id ? `post-${Math.trunc(a.post_id)}-` : ''}${randomToken(8)}.${ext}`;
    const link = await signedUpload(path);
    if (a.post_id) {
      const id = Math.trunc(a.post_id);
      let media_url = link.public_url;
      if (isImage && !a.reset) {
        const before = (await q.get(`posts?id=eq.${id}&select=media_url`))?.[0];
        if (!before) throw new Error('Opslaget findes ikke');
        // Billeder til karruseller lægges til listen; en gammel video eller et Drev-link ryger ud
        const keep = String(before.media_url || '').split(/\s*\n\s*/).filter(u => /\.(jpe?g|png)(\?|$)/i.test(u));
        media_url = [...keep, link.public_url].join('\n');
      }
      const p = await q.patch(`posts?id=eq.${id}`, { media_url, updated_by: actor, updated_at: new Date().toISOString() });
      if (!p) throw new Error('Opslaget findes ikke');
      await log(q, actor, 'upload_link', `Upload-link til ${isImage ? 'billede' : 'video'} på "${p.title}"`, 'post', p.id);
    }
    const type = isImage ? (ext === 'png' ? 'image/png' : 'image/jpeg') : (ext === 'mov' ? 'video/quicktime' : ext === 'webm' ? 'video/webm' : 'video/mp4');
    return { ...link, content_type: type, how: `PUT filen til upload_url inden for 2 timer med Content-Type: ${type}.${isImage ? ' Billedet er lagt til som ny linje i media_url; kald igen for næste billede.' : ''}` };
  },

  async import_media(q, a, actor) {
    const p = await q.one(`posts?id=eq.${Math.trunc(a.post_id)}&select=id,title,media_url,notes`);
    if (!p) throw new Error('Opslaget findes ikke');
    if (a.url) p.media_url = String(a.url);
    if (!p.media_url) throw new Error('Opslaget har intet link at hente fra');
    return pullMedia(q, p, actor);
  },

  async send_message(q, a, actor) {
    const to = a.to || 'priess';
    if (!['priess', 'claude', 'chatgpt'].includes(to) || to === actor) throw new Error('Ugyldig modtager');
    const text = clip(String(a.body || '').trim(), 8000);
    if (!text) throw new Error('Beskeden er tom');
    const m = await q.insert('messages', { sender: actor, recipient: to, body: text, reply_to: a.reply_to ? Math.trunc(a.reply_to) : null, read_by: [actor] });
    if (to === 'priess') { await notify(q, { title: `💬 ${who(actor)}`, body: clip(text, 250), url: '/#beskeder', tag: `msg-${actor}` }); return { id: m.id, sent: true }; }
    // Til den anden agent: den svarer med det samme (live, via API), så I kan løse ting sammen
    const { agentReply } = await import('./chat.js');
    const job = agentReply(q, to, m).catch((e) => console.error('agent-svar', e));
    waitUntil(job);
    return { id: m.id, sent: true, note: `${who(to)} svarer live om ca. ½–2 min. Hent svaret med list_messages (det er stilet til dig).` };
  },

  async update_settings(q, a, actor) {
    const row = { updated_by: actor, updated_at: new Date().toISOString() };
    if (a.daily_targets && typeof a.daily_targets === 'object') {
      row.daily_targets = Object.fromEntries(Object.entries(a.daily_targets).filter(([k]) => PLATFORMS.includes(k)).map(([k, v]) => [k, Math.max(0, Math.min(20, Math.trunc(Number(v) || 0)))]));
    }
    if (a.goals && typeof a.goals === 'object') row.goals = Object.fromEntries(Object.entries(a.goals).filter(([k]) => ['youtube', 'tiktok', 'instagram'].includes(k)).map(([k, v]) => [k, Math.max(0, Math.trunc(Number(v) || 0))]));
    if (a.strategy != null) row.strategy = clip(a.strategy, 10000);
    if (a.style_rules != null) row.style_rules = clip(a.style_rules, 10000);
    const s = await q.patch('settings?id=eq.1', row);
    await log(q, actor, 'update_settings', `Ændrede ${Object.keys(row).filter((k) => !k.startsWith('updated')).join(', ')}`, 'settings', 1);
    return s;
  },
};

// ---------- JSON-RPC ----------
async function authenticate(q, req) {
  const token = bearer(req);
  if (!token) return null;
  const row = await q.one(`oauth_tokens?token_hash=eq.${sha256(token)}&kind=eq.access&select=client_id,user_id,expires_at,oauth_clients(client_name)`);
  if (!row || new Date(row.expires_at) < new Date()) return null;
  return { actor: actorOf(row.oauth_clients?.client_name), clientId: row.client_id };
}

async function rpc(q, msg, who) {
  const { id, method, params = {} } = msg || {};
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid Request');
  if (id === undefined) return null; // notifikation, fx notifications/initialized

  switch (method) {
    case 'initialize': {
      const v = VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0];
      return reply({
        protocolVersion: v,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'oddblink-central', title: 'OddBlink Central', version: '1.0.0' },
        instructions: 'OddBlink Central er den fælles redaktion for OddBlink (@oddblinkfacts), et engelsksproget faktamedie på YouTube Shorts, TikTok og Instagram. Claude og ChatGPT arbejder i de samme data. Kald altid get_briefing først, følg strategien og stilreglerne derfra, tag dine åbne opgaver, og afslut opgaver med update_task. Har du ulæste beskeder (unread_messages i briefingen), så læs dem med list_messages og svar med send_message. Godkend eller udgiv aldrig selv: sæt færdige kladder til review, så godkender priess dem.',
      });
    }
    case 'ping': return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false } })) });
    case 'tools/call': {
      const fn = HANDLERS[params.name];
      if (!fn) return fail(-32602, `Ukendt værktøj: ${params.name}`);
      try {
        const out = await fn(q, params.arguments || {}, who.actor);
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], structuredContent: Array.isArray(out) ? { items: out } : out, isError: false });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: `Fejl: ${e.message}` }], isError: true });
      }
    }
    case 'resources/list': return reply({ resources: [] });
    case 'prompts/list': return reply({ prompts: [] });
    default: return fail(-32601, `Ukendt metode: ${method}`);
  }
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  const base = baseUrl(req);
  const challenge = `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="oddblink"`;
  if (req.method === 'GET') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Brug POST (Streamable HTTP uden SSE)' }); }
  if (req.method === 'DELETE') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).end();

  let q; let who;
  try {
    q = db();
    who = await authenticate(q, req);
  } catch (e) {
    console.error('mcp auth', e);
    return res.status(500).json({ error: 'server_error' });
  }
  if (!who) {
    res.setHeader('WWW-Authenticate', challenge);
    return res.status(401).json({ error: 'invalid_token', error_description: 'Forbind med OAuth først' });
  }

  let payload;
  try { payload = body(req); } catch { return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  const batch = Array.isArray(payload);
  const out = (await Promise.all((batch ? payload : [payload]).map((m) => rpc(q, m, who)))).filter(Boolean);
  if (!out.length) return res.status(202).end();
  res.setHeader('Content-Type', 'application/json');
  return res.status(200).json(batch ? out : out[0]);
}
