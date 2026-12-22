// Forbind YouTube, Instagram og TikTok med deres officielle login (OAuth), og hent tal.
//   POST {action:"status"}            -> hvad er forbundet (kræver at priess er logget ind)
//   POST {action:"start", platform}   -> adressen til platformens eget login-vindue
//   POST {action:"sync"}              -> hent tal nu
//   POST {action:"disconnect", platform}
//   GET  /connect/<platform>/callback -> platformen sender priess tilbage hertil efter login
import { db, body, bearer, whoAmI, randomToken } from './_lib.js';
import { PLATFORMS, syncAll, connStatus, saveConn } from './_platforms.js';

// Fast adresse (skal stå præcis sådan i hver platforms udvikler-app)
const redirectFor = (req, p) => `${(process.env.PUBLIC_URL || 'https://oddblink-central.vercel.app').replace(/\/+$/, '')}/connect/${p}/callback`;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const q = db();
    if (req.method === 'GET' && req.query?.step === 'callback') return callback(req, res, q);
    if (req.method !== 'POST') return res.status(405).json({ error: 'Kun POST' });
    if (!(await whoAmI(bearer(req)))) return res.status(401).json({ error: 'Log ind i Centralen først' });
    const b = body(req);
    if (b.action === 'status') return res.json(await connStatus(q));
    if (b.action === 'sync') {
      const r = await syncAll(q);
      await q.insert('activity', { actor: 'api', action: 'stats', summary: `Tal hentet fra platformene: ${Object.entries(r).filter(([, v]) => v.connected && !v.error).map(([k, v]) => `${PLATFORMS[k].name} ${v.followers} følgere`).join(' · ') || 'ingen forbundet'}`, ref_type: 'stats' }).catch(() => {});
      return res.json(r);
    }
    const P = PLATFORMS[b.platform];
    if (!P) return res.status(400).json({ error: 'Ukendt platform' });
    if (b.action === 'disconnect') { await q.del(`app_secrets?key=eq.conn:${b.platform}`); return res.json({ ok: true }); }
    if (b.action === 'start') {
      if (!P.configured()) return res.status(400).json({ error: `${P.name}-appens nøgler mangler på Vercel. Følg guiden.` });
      const state = randomToken(24);
      await q.upsert('app_secrets', { key: `oauth_state:${state}`, value: { p: b.platform, exp: Date.now() + 15 * 60000 } }, 'key');
      return res.json({ url: P.authUrl(redirectFor(req, b.platform), state) });
    }
    return res.status(400).json({ error: 'Ukendt handling' });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e).slice(0, 300) });
  }
}

async function callback(req, res, q) {
  const { p, code, state, error, error_description } = req.query;
  const back = (msg) => res.redirect(302, `/?forbundet=${encodeURIComponent(msg)}#statistik`);
  const P = PLATFORMS[p];
  if (!P) return back('Ukendt platform');
  if (error) return back(`${P.name}: ${error_description || error}`);
  const st = state && (await q.one(`app_secrets?key=eq.${encodeURIComponent(`oauth_state:${state}`)}&select=value`))?.value;
  if (state) await q.del(`app_secrets?key=eq.${encodeURIComponent(`oauth_state:${state}`)}`).catch(() => {});
  if (!st || st.p !== p || st.exp < Date.now()) return back(`${P.name}: login udløbet, prøv igen`);
  try {
    const tok = await P.exchange(String(code || ''), redirectFor(req, p));
    await saveConn(q, p, { ...tok, connected_at: new Date().toISOString() });
    await syncAll(q).catch(() => {});
    return back(`${P.name} er forbundet`);
  } catch (e) {
    return back(`${P.name}: ${String(e.message || e).slice(0, 160)}`);
  }
}
