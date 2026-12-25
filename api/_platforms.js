// Officielle platform-API'er: statistik (læsning) og upload af godkendte opslag (se _publish.js).
// Nøglerne til de tre udvikler-apps ligger som miljøvariabler på Vercel; brugernes tokens gemmes i
// tabellen app_secrets (nøgle conn:<platform>), som kun serveren kan læse. Intet herfra sendes til appen.
import { today } from './_lib.js';

const env = (k) => String(process.env[k] || '').trim();
const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null)).toString();

async function getJson(url, init) {
  const r = await fetch(url, init);
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch { /* tekst */ }
  if (!r.ok || j?.error?.code && j.error.code !== 'ok') {
    const msg = j?.error?.message || j?.error_description || j?.error?.code || t.slice(0, 200);
    throw new Error(`${new URL(url).host} ${r.status}: ${msg}`);
  }
  return j;
}

// Find platformens id for et opslag ud fra dets link
export function externalId(platform, url) {
  const u = String(url || '');
  if (platform === 'youtube') return u.match(/(?:shorts\/|youtu\.be\/|[?&]v=)([\w-]{11})/)?.[1] || null;
  if (platform === 'tiktok') return u.match(/\/video\/(\d+)/)?.[1] || null;
  if (platform === 'instagram') return u.match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/)?.[1] || null;
  return null;
}
export const familyOf = (postPlatform) => (postPlatform.startsWith('youtube') ? 'youtube' : postPlatform.startsWith('instagram') ? 'instagram' : postPlatform === 'tiktok' ? 'tiktok' : null);

export const PLATFORMS = {
  youtube: {
    name: 'YouTube',
    configured: () => !!(env('GOOGLE_CLIENT_ID') && env('GOOGLE_CLIENT_SECRET')),
    authUrl: (redirect, state) => `https://accounts.google.com/o/oauth2/v2/auth?${form({
      client_id: env('GOOGLE_CLIENT_ID'), redirect_uri: redirect, response_type: 'code', state,
      scope: 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/yt-analytics.readonly', access_type: 'offline', prompt: 'select_account consent',
    })}`,
    async exchange(code, redirect) {
      const j = await getJson('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ code, client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), redirect_uri: redirect, grant_type: 'authorization_code' }) });
      return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
    },
    async refresh(c) {
      if (c.access_token && c.expires_at > Date.now()) return c;
      const j = await getJson('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ refresh_token: c.refresh_token, client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), grant_type: 'refresh_token' }) });
      return { ...c, access_token: j.access_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
    },
    async fetchStats(c, ids) {
      const h = { headers: { Authorization: `Bearer ${c.access_token}` } };
      const ch = (await getJson('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', h)).items?.[0];
      if (!ch) throw new Error('Kontoen har ingen YouTube-kanal');
      const items = {};
      for (let i = 0; i < ids.length; i += 50) {
        const v = await getJson(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.slice(i, i + 50).join(',')}`, h);
        for (const x of v.items || []) items[x.id] = { views: +x.statistics.viewCount || 0, likes: +x.statistics.likeCount || 0, comments: +x.statistics.commentCount || 0 };
      }
      // YouTube Analytics: "blev og så" (engagedViews / views) og gennemsnitlig visningsprocent pr. video.
      // Kræver scope yt-analytics.readonly; mangler det (gammel forbindelse), springes det over uden at stoppe resten.
      let analytics_error = null;
      try {
        const end = new Date().toISOString().slice(0, 10);
        for (let i = 0; i < ids.length; i += 200) {
          const r = await getJson(`https://youtubeanalytics.googleapis.com/v2/reports?${form({ ids: 'channel==MINE', startDate: '2020-01-01', endDate: end,
            metrics: 'views,engagedViews,averageViewPercentage', dimensions: 'video', filters: `video==${ids.slice(i, i + 200).join(',')}`, maxResults: 200 })}`, h);
          for (const [vid, v, ev, avp] of r.rows || []) {
            if (!items[vid]) continue;
            if (v > 0) items[vid].stayed_pct = Math.round((ev / v) * 1000) / 10;
            if (avp != null) items[vid].avg_view_pct = Math.round(avp * 10) / 10;
          }
        }
      } catch (e) { analytics_error = String(e.message || e).slice(0, 200); }
      return { account: ch.snippet?.title, followers: +ch.statistics.subscriberCount || 0, views: +ch.statistics.viewCount || 0, items, analytics_error };
    },
  },

  instagram: {
    // "Instagram API med Instagram-login": kræver en Creator- eller Business-konto, men ingen Facebook-side
    name: 'Instagram',
    configured: () => !!(env('INSTAGRAM_APP_ID') && env('INSTAGRAM_APP_SECRET')),
    authUrl: (redirect, state) => `https://www.instagram.com/oauth/authorize?${form({
      client_id: env('INSTAGRAM_APP_ID'), redirect_uri: redirect, response_type: 'code', state,
      scope: 'instagram_business_basic,instagram_business_manage_insights',
    })}`,
    async exchange(code, redirect) {
      const short = await getJson('https://api.instagram.com/oauth/access_token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ client_id: env('INSTAGRAM_APP_ID'), client_secret: env('INSTAGRAM_APP_SECRET'), grant_type: 'authorization_code', redirect_uri: redirect, code }) });
      const long = await getJson(`https://graph.instagram.com/access_token?${form({ grant_type: 'ig_exchange_token', client_secret: env('INSTAGRAM_APP_SECRET'), access_token: short.access_token })}`);
      return { access_token: long.access_token, expires_at: Date.now() + (long.expires_in || 5184000) * 1000, refreshed_at: Date.now() };
    },
    async refresh(c) {
      // Langtidstokens holder 60 dage; forny én gang i døgnet
      if (Date.now() - (c.refreshed_at || 0) < 86400000) return c;
      const j = await getJson(`https://graph.instagram.com/refresh_access_token?${form({ grant_type: 'ig_refresh_token', access_token: c.access_token })}`);
      return { ...c, access_token: j.access_token, expires_at: Date.now() + (j.expires_in || 5184000) * 1000, refreshed_at: Date.now() };
    },
    async fetchStats(c) {
      const t = encodeURIComponent(c.access_token);
      const me = await getJson(`https://graph.instagram.com/v23.0/me?fields=username,followers_count,media_count&access_token=${t}`);
      const media = (await getJson(`https://graph.instagram.com/v23.0/me/media?fields=id,permalink,like_count,comments_count,timestamp&limit=50&access_token=${t}`)).data || [];
      const items = {};
      let views = 0;
      await Promise.all(media.map(async (m) => {
        const code = externalId('instagram', m.permalink);
        let v = 0, shares = 0;
        try {
          const ins = (await getJson(`https://graph.instagram.com/v23.0/${m.id}/insights?metric=views,shares&access_token=${t}`)).data || [];
          v = ins.find((x) => x.name === 'views')?.values?.[0]?.value || 0;
          shares = ins.find((x) => x.name === 'shares')?.values?.[0]?.value || 0;
        } catch { /* fx Stories og ældre opslag uden tal */ }
        views += v;
        if (code) items[code] = { views: v, likes: m.like_count || 0, comments: m.comments_count || 0, shares };
      }));
      return { account: me.username, followers: me.followers_count || 0, views, items };
    },
  },

  tiktok: {
    // TikTok Login Kit + Display API (kun læsning). Upload (Content Posting API) kræver TikToks godkendelse og er fase 2.
    name: 'TikTok',
    configured: () => !!(env('TIKTOK_CLIENT_KEY') && env('TIKTOK_CLIENT_SECRET')),
    authUrl: (redirect, state) => `https://www.tiktok.com/v2/auth/authorize/?${form({
      client_key: env('TIKTOK_CLIENT_KEY'), redirect_uri: redirect, response_type: 'code', state,
      scope: 'user.info.basic,user.info.stats,video.list,video.upload,video.publish',
    })}`,
    async exchange(code, redirect) {
      const j = await getJson('https://open.tiktokapis.com/v2/oauth/token/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ client_key: env('TIKTOK_CLIENT_KEY'), client_secret: env('TIKTOK_CLIENT_SECRET'), code, grant_type: 'authorization_code', redirect_uri: redirect }) });
      return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
    },
    async refresh(c) {
      if (c.access_token && c.expires_at > Date.now()) return c;
      const j = await getJson('https://open.tiktokapis.com/v2/oauth/token/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ client_key: env('TIKTOK_CLIENT_KEY'), client_secret: env('TIKTOK_CLIENT_SECRET'), grant_type: 'refresh_token', refresh_token: c.refresh_token }) });
      return { ...c, access_token: j.access_token, refresh_token: j.refresh_token || c.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
    },
    async fetchStats(c) {
      const h = { Authorization: `Bearer ${c.access_token}` };
      const u = (await getJson('https://open.tiktokapis.com/v2/user/info/?fields=display_name,follower_count,likes_count,video_count', { headers: h })).data?.user || {};
      const items = {};
      let views = 0, cursor = null;
      for (let page = 0; page < 5; page++) {
        const j = await getJson('https://open.tiktokapis.com/v2/video/list/?fields=id,share_url,view_count,like_count,comment_count,share_count', {
          method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ max_count: 20, ...(cursor ? { cursor } : {}) }) });
        for (const v of j.data?.videos || []) {
          views += v.view_count || 0;
          items[v.id] = { views: v.view_count || 0, likes: v.like_count || 0, comments: v.comment_count || 0, shares: v.share_count || 0 };
        }
        if (!j.data?.has_more) break;
        cursor = j.data.cursor;
      }
      return { account: u.display_name, followers: u.follower_count || 0, views, items };
    },
  },
};

export const loadConn = async (q, p) => (await q.one(`app_secrets?key=eq.conn:${p}&select=value`))?.value || null;
export const saveConn = (q, p, v) => q.upsert('app_secrets', { key: `conn:${p}`, value: v }, 'key');

// Hent tal fra alle forbundne platforme og skriv dem i Centralen (kanaltal + tal på de enkelte opslag)
export async function syncAll(q) {
  const out = {};
  const posts = await q.get('posts?status=in.(approved,scheduled,published)&post_url=neq.&select=id,platform,post_url,views,likes,comments,shares,stayed_pct,avg_view_pct&order=id.desc&limit=300');
  for (const [p, P] of Object.entries(PLATFORMS)) {
    const c0 = await loadConn(q, p);
    if (!c0) { out[p] = { connected: false, configured: P.configured() }; continue; }
    try {
      const c = await P.refresh(c0);
      const mine = posts.filter((x) => familyOf(x.platform) === p).map((x) => ({ ...x, ext: externalId(p, x.post_url) })).filter((x) => x.ext);
      const s = await P.fetchStats(c, [...new Set(mine.map((x) => x.ext))]);
      await saveConn(q, p, { ...c, account: s.account, last_sync: new Date().toISOString(), last_error: null });
      // Platforme svarer af og til med 0 visninger på alt (fx TikTok-sandbox). Tal kan ikke falde, så nuller overskriver aldrig rigtige tal.
      const prevTotal = Number((await q.one(`channel_stats?platform=eq.${p}&views=gt.0&order=day.desc&limit=1&select=views`))?.views || 0);
      const glitch = !s.views && prevTotal > 0;
      await q.upsert('channel_stats', [{ platform: p, day: today(), followers: s.followers, views: glitch ? prevTotal : s.views, updated_by: 'api', updated_at: new Date().toISOString() }], 'platform,day');
      let updated = 0;
      for (const x of mine) {
        const n = s.items[x.ext];
        if (!n || glitch) continue;
        const keep = (k, v) => Math.max(Number(v) || 0, Number(x[k]) || 0);
        const row = { views: keep('views', n.views), likes: keep('likes', n.likes), comments: keep('comments', n.comments), ...(n.shares != null ? { shares: keep('shares', n.shares) } : {}),
          ...(n.stayed_pct != null ? { stayed_pct: n.stayed_pct } : {}), ...(n.avg_view_pct != null ? { avg_view_pct: n.avg_view_pct } : {}) };
        if (Object.keys(row).some((k) => Number(row[k]) !== Number(x[k]))) { await q.patch(`posts?id=eq.${x.id}`, { ...row, updated_by: 'api' }); updated++; }
      }
      out[p] = { connected: true, account: s.account, followers: s.followers, views: glitch ? prevTotal : s.views, posts_updated: updated, ...(glitch ? { warning: 'platformen svarede 0 visninger; gamle tal beholdt' } : {}), ...(s.analytics_error ? { analytics_error: s.analytics_error } : {}) };
    } catch (e) {
      await saveConn(q, p, { ...c0, last_error: String(e.message || e).slice(0, 300), last_error_at: new Date().toISOString() }).catch(() => {});
      out[p] = { connected: true, error: String(e.message || e).slice(0, 300) };
    }
  }
  return out;
}

// Til appen: hvad er forbundet (aldrig tokens)
export async function connStatus(q) {
  const out = {};
  for (const [p, P] of Object.entries(PLATFORMS)) {
    const c = await loadConn(q, p);
    out[p] = { name: P.name, configured: P.configured(), connected: !!c, account: c?.account || null, last_sync: c?.last_sync || null, error: c?.last_error || null };
  }
  out.zernio = { configured: !!String(process.env.ZERNIO_API_KEY || '').trim() };
  return out;
}
