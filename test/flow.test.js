// Hele vejen igennem: en agent registrerer sig, du godkender, agenten får en nøgle og bruger MCP-værktøjerne.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { fakeSupabase, call } from './fake-supabase.js';

process.env.SUPABASE_URL = 'https://db.test';
process.env.SUPABASE_ANON_KEY = 'anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';

const fake = fakeSupabase();
globalThis.fetch = fake.fetchImpl;
let oauth; let mcp;
before(async () => {
  oauth = (await import('../api/oauth.js')).default;
  mcp = (await import('../api/mcp.js')).default;
  fake.tables.settings = [{ id: 1, daily_targets: { youtube_shorts: 4 }, goals: {}, strategy: 'S', style_rules: 'R' }];
});

async function connect(clientName) {
  const reg = await call(oauth, { method: 'POST', query: { step: 'register' }, body: { client_name: clientName, redirect_uris: ['https://agent.test/callback'] } });
  assert.equal(reg.statusCode, 201);
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const ok = await call(oauth, { method: 'POST', query: { step: 'approve' }, headers: { authorization: 'Bearer user-token' }, body: { client_id: reg.body.client_id, redirect_uri: 'https://agent.test/callback', state: 'xyz', code_challenge: challenge, code_challenge_method: 'S256' } });
  assert.equal(ok.statusCode, 200);
  const back = new URL(ok.body.redirect);
  assert.equal(back.searchParams.get('state'), 'xyz');
  const tok = await call(oauth, { method: 'POST', query: { step: 'token' }, body: `grant_type=authorization_code&code=${back.searchParams.get('code')}&client_id=${reg.body.client_id}&redirect_uri=${encodeURIComponent('https://agent.test/callback')}&code_verifier=${verifier}` });
  assert.equal(tok.statusCode, 200, JSON.stringify(tok.body));
  return { ...tok.body, client_id: reg.body.client_id, code: back.searchParams.get('code'), verifier };
}
const rpc = (token, method, params, id = 1) => call(mcp, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: { jsonrpc: '2.0', id, method, params } });

test('metadata peger på de rigtige adresser', async () => {
  const r = await call(oauth, { query: { step: 'resource' } });
  assert.equal(r.body.resource, 'https://central.test/mcp');
  const m = await call(oauth, { query: { step: 'metadata' } });
  assert.equal(m.body.token_endpoint, 'https://central.test/oauth/token');
  assert.deepEqual(m.body.code_challenge_methods_supported, ['S256']);
});

test('MCP uden nøgle giver 401 med henvisning til OAuth', async () => {
  const r = await call(mcp, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } });
  assert.equal(r.statusCode, 401);
  assert.match(r.headers['www-authenticate'], /resource_metadata="https:\/\/central\.test\/\.well-known\/oauth-protected-resource"/);
});

test('godkendelse kræver login', async () => {
  const r = await call(oauth, { method: 'POST', query: { step: 'approve' }, headers: { authorization: 'Bearer forkert' }, body: {} });
  assert.equal(r.statusCode, 401);
});

test('forkert PKCE og genbrugt kode afvises', async () => {
  const c = await connect('Claude');
  const again = await call(oauth, { method: 'POST', query: { step: 'token' }, body: { grant_type: 'authorization_code', code: c.code, code_verifier: c.verifier } });
  assert.equal(again.statusCode, 400);
  const reg = await call(oauth, { method: 'POST', query: { step: 'register' }, body: { client_name: 'X', redirect_uris: ['https://x.test/cb'] } });
  const ok = await call(oauth, { method: 'POST', query: { step: 'approve' }, headers: { authorization: 'Bearer user-token' }, body: { client_id: reg.body.client_id, redirect_uri: 'https://x.test/cb', code_challenge: 'abc', code_challenge_method: 'S256' } });
  const code = new URL(ok.body.redirect).searchParams.get('code');
  const bad = await call(oauth, { method: 'POST', query: { step: 'token' }, body: { grant_type: 'authorization_code', code, code_verifier: 'wrong' } });
  assert.equal(bad.statusCode, 400);
  const evil = await call(oauth, { method: 'POST', query: { step: 'approve' }, headers: { authorization: 'Bearer user-token' }, body: { client_id: reg.body.client_id, redirect_uri: 'https://evil.test/cb', code_challenge: 'abc' } });
  assert.equal(evil.statusCode, 400);
});

test('Claude og ChatGPT arbejder i de samme data, og loggen viser hvem', async () => {
  const claude = await connect('Claude');
  const gpt = await connect('ChatGPT');

  const init = await rpc(claude.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude' } });
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  const note = await call(mcp, { method: 'POST', headers: { authorization: `Bearer ${claude.access_token}` }, body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  assert.equal(note.statusCode, 202);
  const tools = await rpc(claude.access_token, 'tools/list', {});
  assert.ok(tools.body.result.tools.some((t) => t.name === 'get_briefing'));

  const idea = await rpc(claude.access_token, 'tools/call', { name: 'add_idea', arguments: { title: 'Burry', angle: 'Big Short', score: 8, sources: [{ title: 'NYT', url: 'https://nyt.com' }] } });
  assert.equal(idea.body.result.isError, false);
  const ideaId = idea.body.result.structuredContent.id;

  const post = await rpc(gpt.access_token, 'tools/call', { name: 'create_post', arguments: { platform: 'tiktok', title: 'Burry video', idea_id: ideaId, scheduled_at: '2026-12-22T13:00:00+01:00', hashtags: ['#money', 'OddBlink'] } });
  const p = post.body.result.structuredContent;
  assert.equal(p.scheduled_at, '2026-12-22T12:00:00.000Z');
  assert.deepEqual(p.hashtags, ['money', 'OddBlink']);
  assert.equal(p.created_by, 'chatgpt');

  const review = await rpc(claude.access_token, 'tools/call', { name: 'update_post', arguments: { id: p.id, review: 'Faktatjekket', status: 'review' } });
  assert.equal(review.body.result.structuredContent.updated_by, 'claude');
  const approve = await rpc(claude.access_token, 'tools/call', { name: 'update_post', arguments: { id: p.id, status: 'approved' } });
  assert.equal(approve.body.result.isError, true);

  const task = await rpc(claude.access_token, 'tools/call', { name: 'create_task', arguments: { title: 'Producér', assignee: 'chatgpt' } });
  const mine = await rpc(gpt.access_token, 'tools/call', { name: 'list_tasks', arguments: {} });
  assert.ok(mine.body.result.structuredContent.items.some((t) => t.id === task.body.result.structuredContent.id));

  const brief = await rpc(gpt.access_token, 'tools/call', { name: 'get_briefing', arguments: {} });
  assert.equal(brief.body.result.structuredContent.you_are, 'chatgpt');

  const actors = fake.tables.activity.map((a) => a.actor);
  assert.ok(actors.includes('claude') && actors.includes('chatgpt'));

  const bad = await rpc(gpt.access_token, 'tools/call', { name: 'create_post', arguments: { platform: 'myspace', title: 'x' } });
  assert.equal(bad.body.result.isError, true);
});

test('fornyelsesnøgle giver ny adgang og kan kun bruges én gang', async () => {
  const c = await connect('ChatGPT');
  const r1 = await call(oauth, { method: 'POST', query: { step: 'token' }, body: { grant_type: 'refresh_token', refresh_token: c.refresh_token, client_id: c.client_id } });
  assert.equal(r1.statusCode, 200);
  const r2 = await call(oauth, { method: 'POST', query: { step: 'token' }, body: { grant_type: 'refresh_token', refresh_token: c.refresh_token, client_id: c.client_id } });
  assert.equal(r2.statusCode, 400);
  const ping = await rpc(r1.body.access_token, 'ping', {});
  assert.deepEqual(ping.body.result, {});
});

test('beskeder: du skriver, agenten ser dem i briefingen, læser og svarer', async () => {
  const claude = await connect('Claude');
  fake.tables.messages = [
    { id: 9001, sender: 'priess', recipient: 'claude', body: 'Hej Claude', read_by: [], created_at: new Date().toISOString() },
    { id: 9002, sender: 'priess', recipient: 'chatgpt', body: 'Kun til GPT', read_by: [], created_at: new Date().toISOString() },
    { id: 9003, sender: 'priess', recipient: 'both', body: 'Til begge', read_by: [], created_at: new Date().toISOString() },
  ];
  const brief = await rpc(claude.access_token, 'tools/call', { name: 'get_briefing', arguments: {} });
  assert.deepEqual(brief.body.result.structuredContent.unread_messages.map((m) => m.id), [9001, 9003]);
  const read = await rpc(claude.access_token, 'tools/call', { name: 'list_messages', arguments: {} });
  assert.equal(read.body.result.structuredContent.unread, 2);
  const again = await rpc(claude.access_token, 'tools/call', { name: 'list_messages', arguments: {} });
  assert.equal(again.body.result.structuredContent.unread, 0);
  const sent = await rpc(claude.access_token, 'tools/call', { name: 'send_message', arguments: { body: 'Hej igen', reply_to: 9001 } });
  assert.equal(sent.body.result.isError, false);
  const mine = fake.tables.messages.find((m) => m.body === 'Hej igen');
  assert.equal(mine.sender, 'claude');
  assert.equal(mine.recipient, 'priess');
});
