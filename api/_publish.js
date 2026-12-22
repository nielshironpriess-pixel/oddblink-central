// Fase 2: Centralen poster selv. Kun opslag, som priess har godkendt i appen (status approved),
// som er markeret til autopost (sættes når priess godkender, og kun for platforme hvor "Centralen poster selv" er slået til),
// som har en video i Centralen, og hvis tidspunkt er nået. Intet andet kan få noget ud på platformene.
//
// Platformenes spærre indtil appen har bestået deres gennemgang (audit):
//   YouTube: videoer fra en ikke-godkendt API-app bliver låst som private.
//   TikTok:  en ikke-godkendt app må ikke poste offentligt, så videoen sendes til TikTok-indbakken som kladde,
//            hvor priess trykker "Post" i TikTok-appen. Når auditten er bestået, sættes tiktok_mode = "direct".
import { PLATFORMS, loadConn, saveConn } from './_platforms.js';
import { notify } from './_push.js';
import { clip } from './_lib.js';

const FAMILY = { youtube_shorts: 'youtube', tiktok: 'tiktok' };
const MAX_BYTES = 250 * 1024 * 1024;

async function jsonOrThrow(r, what) {
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch { /* tekst */ }
  if (!r.ok || (j?.error?.code && j.error.code !== 'ok')) throw new Error(`${what} ${r.status}: ${clip(j?.error?.message || j?.error?.code || t, 220)}`);
  return j;
}

async function download(url) {
  if (!/^https:\/\//.test(url || '')) throw new Error('Opslaget har ingen video i Centralen');
  const r = await fetch(url);
  const type = (r.headers.get('content-type') || '').split(';')[0];
  if (!r.ok || !type.startsWith('video/')) throw new Error(`Videofilen kunne ikke hentes (${r.status} ${type || 'ukendt type'})`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error('Videoen er større end 250 MB');
  return { buf, type };
}

const tags = (p) => (p.hashtags || []).map((h) => `#${String(h).replace(/^#/, '')}`).join(' ');

async function toYouTube(c, p, file) {
  const title = clip(`${p.title}${/#shorts/i.test(p.title) ? '' : ' #Shorts'}`, 100);
  const description = clip([p.caption, tags(p)].filter(Boolean).join('\n\n'), 4900);
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.access_token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type, 'X-Upload-Content-Length': String(file.buf.length) },
    body: JSON.stringify({ snippet: { title, description, categoryId: '24', defaultLanguage: 'en', defaultAudioLanguage: 'en' },
      status: { privacyStatus: 'public', selfDeclaredMadeForKids: false, embeddable: true } }),
  });
  if (!init.ok) await jsonOrThrow(init, 'YouTube');
  const loc = init.headers.get('location');
  if (!loc) throw new Error('YouTube gav ingen upload-adresse');
  const v = await jsonOrThrow(await fetch(loc, { method: 'PUT', headers: { 'Content-Type': file.type, 'Content-Length': String(file.buf.length) }, body: file.buf }), 'YouTube upload');
  const priv = v.status?.privacyStatus;
  return { post_url: `https://youtube.com/shorts/${v.id}`, visibility: priv || 'ukendt',
    note: priv && priv !== 'public' ? `YouTube låste videoen som ${priv}, indtil appen har bestået YouTubes gennemgang. Gør den offentlig i YouTube Studio.` : '' };
}

async function toTikTok(c, p, file, mode) {
  const h = { Authorization: `Bearer ${c.access_token}`, 'Content-Type': 'application/json; charset=UTF-8' };
  const source_info = { source: 'FILE_UPLOAD', video_size: file.buf.length, chunk_size: file.buf.length, total_chunk_count: 1 };
  let init;
  if (mode === 'direct') {
    const info = (await jsonOrThrow(await fetch('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', { method: 'POST', headers: h, body: '{}' }), 'TikTok')).data || {};
    const opts = info.privacy_level_options || [];
    const privacy_level = opts.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : opts[0] || 'SELF_ONLY';
    init = await jsonOrThrow(await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', { method: 'POST', headers: h,
      body: JSON.stringify({ post_info: { title: clip([p.caption, tags(p)].filter(Boolean).join(' '), 2200), privacy_level, disable_comment: false, disable_duet: false, disable_stitch: false }, source_info }) }), 'TikTok');
  } else {
    init = await jsonOrThrow(await fetch('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/', { method: 'POST', headers: h, body: JSON.stringify({ source_info }) }), 'TikTok');
  }
  const { publish_id, upload_url } = init.data || {};
  if (!upload_url) throw new Error('TikTok gav ingen upload-adresse');
  const n = file.buf.length;
  const up = await fetch(upload_url, { method: 'PUT', headers: { 'Content-Type': file.type, 'Content-Length': String(n), 'Content-Range': `bytes 0-${n - 1}/${n}` }, body: file.buf });
  if (!up.ok) throw new Error(`TikTok upload ${up.status}: ${clip(await up.text(), 200)}`);
  // Vent kort på at TikTok melder et link (kun ved direkte post)
  let post_url = '';
  if (mode === 'direct') {
    for (let i = 0; i < 6 && !post_url; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const s = (await jsonOrThrow(await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', { method: 'POST', headers: h, body: JSON.stringify({ publish_id }) }), 'TikTok')).data || {};
      if (s.status === 'FAILED') throw new Error(`TikTok afviste videoen: ${s.fail_reason || 'ukendt grund'}`);
      const id = s.publicaly_available_post_id?.[0];
      if (id) post_url = `https://www.tiktok.com/@oddblinkfacts/video/${id}`;
    }
  }
  return { post_url, publish_id, visibility: mode === 'direct' ? 'direct' : 'inbox',
    note: mode === 'direct' ? '' : 'Ligger i TikTok-indbakken som kladde. Åbn TikTok-appen og tryk "Post".' };
}

// Kør én runde: find de opslag, der skal ud nu, og send dem. Højst 2 pr. runde (tid).
export async function publishDue(q, { onlyId } = {}) {
  const s = (await q.one('settings?id=eq.1&select=autopost')) || {};
  const ap = s.autopost || {};
  const now = new Date(Date.now() + 2 * 60000).toISOString();
  const filter = onlyId ? `id=eq.${Number(onlyId)}` : `scheduled_at=lte.${now}`;
  const due = await q.get(`posts?${filter}&status=eq.approved&autopost=is.true&platform=in.(youtube_shorts,tiktok)&and=(or(post_url.is.null,post_url.eq.),or(publish_state.is.null,publish_state.eq.error))&order=scheduled_at.asc&limit=2&select=*`);
  const out = [];
  for (const p of due) {
    const fam = FAMILY[p.platform];
    if (!ap[fam]) { out.push({ id: p.id, skipped: 'autopost slået fra for platformen' }); continue; }
    // Lås opslaget, så to samtidige runder ikke sender det to gange
    const locked = await q.patch(`posts?id=eq.${p.id}&status=eq.approved&or=(publish_state.is.null,publish_state.eq.error)`, { publish_state: 'uploading', publish_error: null });
    if (!locked) continue;
    try {
      const c0 = await loadConn(q, fam);
      if (!c0) throw new Error(`${PLATFORMS[fam].name} er ikke forbundet i Centralen`);
      const c = await PLATFORMS[fam].refresh(c0);
      if (c !== c0) await saveConn(q, fam, c);
      const file = await download(p.media_url?.split('\n')[0]);
      const r = fam === 'youtube' ? await toYouTube(c, p, file) : await toTikTok(c, p, file, ap.tiktok_mode === 'direct' ? 'direct' : 'inbox');
      const live = fam === 'youtube' ? r.visibility === 'public' : r.visibility === 'direct';
      await q.patch(`posts?id=eq.${p.id}`, {
        publish_state: live ? 'done' : r.visibility === 'inbox' ? 'inbox' : 'private',
        ...(r.post_url ? { post_url: r.post_url } : {}),
        ...(live || r.visibility === 'private' ? { status: 'published', published_at: new Date().toISOString() } : {}),
        review: clip([p.review, `Centralen sendte videoen til ${PLATFORMS[fam].name} ${new Date().toLocaleString('da-DK', { timeZone: 'Europe/Copenhagen' })}. ${r.note}`].filter(Boolean).join('\n'), 8000),
        updated_by: 'api',
      });
      await q.insert('activity', { actor: 'api', action: 'publish', summary: `Sendte "${clip(p.title, 80)}" til ${PLATFORMS[fam].name}${r.note ? ` (${r.note})` : ''}`, ref_type: 'post', ref_id: p.id }).catch(() => {});
      await notify(q, { title: live ? `Udgivet på ${PLATFORMS[fam].name}` : `${PLATFORMS[fam].name}: ét tryk mangler`, body: live ? p.title : `${p.title}. ${r.note}`, url: `/#kladder`, tag: `pub-${p.id}` });
      out.push({ id: p.id, ok: true, ...r });
    } catch (e) {
      const msg = clip(e.message || e, 300);
      await q.patch(`posts?id=eq.${p.id}`, { publish_state: 'error', publish_error: msg }).catch(() => {});
      await q.insert('activity', { actor: 'api', action: 'fejl', summary: `Kunne ikke sende "${clip(p.title, 80)}" til ${PLATFORMS[fam].name}: ${msg}`, ref_type: 'post', ref_id: p.id }).catch(() => {});
      await notify(q, { title: `Fejl: ${PLATFORMS[fam].name}-upload`, body: `${p.title}: ${msg}`, url: '/#kladder', tag: `pub-${p.id}` });
      out.push({ id: p.id, error: msg });
    }
  }
  return out;
}
