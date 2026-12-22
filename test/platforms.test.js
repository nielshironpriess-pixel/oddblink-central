// Platform-API'er: links genkendes, og en synk skriver kanaltal og opslagstal uden at sende tokens videre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSupabase } from './fake-supabase.js';

process.env.SUPABASE_URL = 'https://db.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
process.env.GOOGLE_CLIENT_ID = 'gid';
process.env.GOOGLE_CLIENT_SECRET = 'gsec';

const fake = fakeSupabase();
const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.host === 'oauth2.googleapis.com') return json({ access_token: 'fresh', expires_in: 3600 });
  if (u.pathname.endsWith('/channels')) return json({ items: [{ snippet: { title: 'OddBlink' }, statistics: { subscriberCount: '120', viewCount: '9000' } }] });
  if (u.pathname.endsWith('/videos')) return json({ items: [{ id: 'abcdefghijk', statistics: { viewCount: '500', likeCount: '40', commentCount: '3' } }] });
  return fake.fetchImpl(url, init);
};
const { externalId, syncAll, connStatus } = await import('../api/_platforms.js');
const { db } = await import('../api/_lib.js');

test('externalId kender links fra alle tre platforme', () => {
  assert.equal(externalId('youtube', 'https://youtube.com/shorts/abcdefghijk?si=x'), 'abcdefghijk');
  assert.equal(externalId('youtube', 'https://www.youtube.com/watch?v=abcdefghijk'), 'abcdefghijk');
  assert.equal(externalId('tiktok', 'https://www.tiktok.com/@oddblinkfacts/video/7451234567890'), '7451234567890');
  assert.equal(externalId('instagram', 'https://www.instagram.com/reel/DAbc_12-x/'), 'DAbc_12-x');
  assert.equal(externalId('instagram', 'https://www.instagram.com/oddblinkfacts/p/XYZ123/'), 'XYZ123');
});

test('synk gemmer kanaltal og tal på opslaget; status viser aldrig tokens', async () => {
  fake.tables.posts = [{ id: 1, platform: 'youtube_shorts', status: 'published', post_url: 'https://youtube.com/shorts/abcdefghijk', views: 0, likes: 0, comments: 0, shares: 0 }];
  fake.tables.app_secrets = [{ key: 'conn:youtube', value: { access_token: 'old', refresh_token: 'r', expires_at: 0 } }];
  const r = await syncAll(db());
  assert.equal(r.youtube.followers, 120);
  assert.equal(r.youtube.posts_updated, 1);
  assert.equal(r.instagram.connected, false);
  assert.equal(fake.tables.posts[0].views, 500);
  assert.equal(fake.tables.channel_stats.find((x) => x.platform === 'youtube').followers, 120);
  const st = await connStatus(db());
  assert.equal(st.youtube.connected, true);
  assert.equal(st.youtube.account, 'OddBlink');
  assert.ok(!JSON.stringify(st).includes('fresh') && !JSON.stringify(st).includes('"r"'));
});
