// Udgiv godkendte opslag på deres tidspunkt. Kaldes hvert 5. minut af databasens tidsplan (pg_cron) med nøglen
// app_secrets "cron_key", eller af priess selv fra appen ({id} = send dette opslag nu, hvis det er godkendt og markeret).
import { db, body, bearer, whoAmI } from './_lib.js';
import { publishDue } from './_publish.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const q = db();
    const key = String(req.headers['x-cron-key'] || '');
    const cron = key && key === (await q.one('app_secrets?key=eq.cron_key&select=value'))?.value?.key;
    if (!cron && !(await whoAmI(bearer(req)))) return res.status(401).json({ error: 'Ikke adgang' });
    const b = req.method === 'POST' ? body(req) : {};
    return res.json({ ran: await publishDue(q, { onlyId: cron ? null : b.id }) });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e).slice(0, 300) });
  }
}
