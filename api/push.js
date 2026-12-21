// Tilmeld/afmeld push-notifikationer. GET = den offentlige nøgle, POST = tilmeld (eller ?step=test), DELETE = afmeld.
import { db, body, bearer, whoAmI, clip } from './_lib.js';
import { vapid, notify } from './_push.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const q = db();
    if (req.method === 'GET') return res.status(200).json({ publicKey: (await vapid(q)).publicKey });
    const user = await whoAmI(bearer(req));
    if (!user) return res.status(401).json({ error: 'Log ind først' });
    const b = body(req);
    if (req.method === 'DELETE') {
      if (b.endpoint) await q.del(`push_subscriptions?endpoint=eq.${encodeURIComponent(b.endpoint)}`);
      return res.status(200).json({ ok: true });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Metoden findes ikke' });
    if (req.query?.step === 'test') return res.status(200).json({ sent: await notify(q, { title: '🔔 Test fra OddBlink', body: 'Notifikationerne virker.', url: '/' }) });
    const s = b.subscription || {};
    if (!/^https:\/\//.test(String(s.endpoint || '')) || !s.keys?.p256dh || !s.keys?.auth) return res.status(400).json({ error: 'Ugyldig tilmelding' });
    await q.upsert('push_subscriptions', { endpoint: clip(s.endpoint, 1000), p256dh: clip(s.keys.p256dh, 200), auth: clip(s.keys.auth, 100), user_id: user, device: clip(b.device, 200) }, 'endpoint');
    await notify(q, { title: '🔔 Notifikationer er slået til', body: 'Du får besked, når noget udgives, venter på dig, et mål nås, eller noget går galt.', url: '/' });
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message });
  }
}
