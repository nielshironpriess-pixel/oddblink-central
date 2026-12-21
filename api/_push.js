// Push-notifikationer til priess' telefon/computer (Web Push). Nøglerne (VAPID) laves automatisk første gang
// og gemmes i tabellen app_secrets, som kun serveren kan læse. Fejl her må aldrig vælte selve handlingen.
import webpush from 'web-push';
import { clip } from './_lib.js';

const CONTACT = 'mailto:push@oddblink-central.invalid';
const NAMES = { claude: 'Claude', chatgpt: 'ChatGPT', priess: 'Dig' };
export const who = (a) => NAMES[a] || a;

export async function vapid(q) {
  const row = await q.one('app_secrets?key=eq.vapid&select=value');
  if (row?.value?.publicKey) return row.value;
  const keys = webpush.generateVAPIDKeys();
  await q.upsert('app_secrets', { key: 'vapid', value: keys }, 'key');
  return (await q.one('app_secrets?key=eq.vapid&select=value'))?.value || keys; // to samtidige kald: brug den, der blev gemt
}

// Send til alle tilmeldte enheder. Enheder, der er afmeldt (404/410), slettes.
export async function notify(q, { title, body = '', url = '/', tag } = {}) {
  try {
    const subs = await q.get('push_subscriptions?select=endpoint,p256dh,auth');
    if (!subs?.length) return 0;
    const keys = await vapid(q);
    webpush.setVapidDetails(CONTACT, keys.publicKey, keys.privateKey);
    const payload = JSON.stringify({ title: clip(title, 120), body: clip(body, 300), url, tag });
    let sent = 0;
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, timeout: 6000, urgency: 'high' });
        sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) await q.del(`push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`).catch(() => {});
        else console.error('push', e.statusCode, e.body || e.message);
      }
    }));
    return sent;
  } catch (e) { console.error('notify', e); return 0; }
}

const PLAT = { youtube_shorts: 'YouTube Shorts', youtube_long: 'YouTube', tiktok: 'TikTok', instagram_feed: 'Instagram', instagram_reel: 'Instagram Reel', instagram_story: 'Instagram Story' };
const CH = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' };
export const MILESTONES = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];

// Et opslag skiftede status: udgivet, eller klar til at du godkender det
export function postNotice(p, before, actor) {
  if (!p?.status || p.status === before) return null;
  const where = PLAT[p.platform] || p.platform;
  if (p.status === 'published') return { title: `🚀 Udgivet på ${where}`, body: `"${p.title}" er ude nu (${who(actor)}).`, url: '/#kladder', tag: `post-${p.id}` };
  if (p.status === 'review') return { title: '👀 Klar til godkendelse', body: `"${p.title}" (${where}) venter på dig.`, url: '/#kladder', tag: `post-${p.id}` };
  return null;
}

// Følgertal krydsede en milepæl eller målet
export function statsNotices(rows, prevMax, goals = {}) {
  const out = [];
  for (const r of rows) {
    if (r.followers == null) continue;
    const before = prevMax[r.platform] ?? 0; const now = r.followers;
    const goal = Number(goals[r.platform] || 0);
    if (goal && before < goal && now >= goal) { out.push({ title: `🎯 Mål nået på ${CH[r.platform]}!`, body: `${now.toLocaleString('da-DK')} følgere. Målet var ${goal.toLocaleString('da-DK')}.`, url: '/#statistik', tag: `goal-${r.platform}` }); continue; }
    const hit = MILESTONES.filter((m) => before < m && now >= m).pop();
    if (hit) out.push({ title: `📈 ${CH[r.platform]} rundede ${hit.toLocaleString('da-DK')} følgere`, body: `Nu ${now.toLocaleString('da-DK')} følgere.`, url: '/#statistik', tag: `ms-${r.platform}` });
  }
  return out;
}
