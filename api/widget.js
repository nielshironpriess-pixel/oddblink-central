// Offentligt, skrivebeskyttet overblik til priess' iPhone-widget.
// Kun tal og tilstande: ingen titler, manuskripter eller andet upubliceret indhold.
import { db, cors } from './_lib.js';
import { HANDLERS } from './mcp.js';

const SHORT = { instagram_feed: 'IG', instagram_reel: 'Reel', tiktok: 'TikTok', youtube_shorts: 'Shorts' };

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).end();
  try {
    const q = db();
    const [pipe, review, next, stats, settings] = await Promise.all([
      HANDLERS.get_pipeline(q),
      q.get('posts?status=eq.review&select=id'),
      q.get(`posts?status=in.(approved,scheduled)&scheduled_at=gte.${new Date().toISOString()}&order=scheduled_at.asc&limit=1&select=platform,scheduled_at,status`),
      q.get('channel_stats?order=day.desc&limit=9&select=platform,day,followers'),
      q.one('settings?id=eq.1&select=goals'),
    ]);
    const ready = ['approved', 'scheduled', 'published'];
    const days = pipe.days.map((d) => ({
      day: d.day,
      slots: d.slots.map((s) => ({
        format: SHORT[s.platform] || s.platform,
        state: s.have < s.need ? 'hole' : s.posts.filter((p) => ready.includes(p.status)).length >= s.need ? 'ok' : 'wip',
        have: s.have, need: s.need,
      })),
    }));
    const followers = {};
    for (const r of stats || []) if (!(r.platform in followers)) followers[r.platform] = r.followers || 0;
    const n = (next || [])[0];
    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
    return res.status(200).json({
      holes: days.reduce((a, d) => a + d.slots.filter((s) => s.state === 'hole').length, 0),
      review: (review || []).length,
      next: n ? { format: SHORT[n.platform] || n.platform, at: n.scheduled_at, status: n.status } : null,
      days,
      followers,
      goals: settings?.goals || {},
      at: new Date().toISOString(),
    });
  } catch (e) {
    console.error('widget', e);
    return res.status(500).json({ error: 'server_error' });
  }
}
