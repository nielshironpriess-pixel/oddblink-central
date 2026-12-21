// Live chat: priess skriver, Claude og ChatGPT svarer med det samme og kan bruge Centralens værktøjer.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSupabase, call } from './fake-supabase.js';

process.env.SUPABASE_URL = 'https://db.test';
process.env.SUPABASE_ANON_KEY = 'anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
process.env.ANTHROPIC_API_KEY = 'test-anthropic';
process.env.OPENAI_API_KEY = 'test-openai';

const fake = fakeSupabase();
const seen = { claude: [], openai: [] };
const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(typeof url === 'string' ? url : url.url);
  if (u.host === 'api.anthropic.com') {
    const b = JSON.parse(init.body); seen.claude.push(b);
    const usage = { input_tokens: 10, output_tokens: 5 };
    if (seen.claude.length === 1) return json({ id: 'm1', type: 'message', role: 'assistant', model: b.model, stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: 'tu1', name: 'get_briefing', input: {} }] });
    return json({ id: 'm2', type: 'message', role: 'assistant', model: b.model, stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'Hej fra Claude' }] });
  }
  if (u.host === 'api.openai.com') {
    const b = JSON.parse(init.body); seen.openai.push(b);
    if (seen.openai.length === 1) return json({ id: 'r1', object: 'response', output: [{ type: 'function_call', call_id: 'c1', name: 'list_posts', arguments: '{"limit":2}' }] });
    return json({ id: 'r2', object: 'response', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hej fra ChatGPT', annotations: [] }] }] });
  }
  return fake.fetchImpl(url, init);
};

let chat;
before(async () => {
  chat = (await import('../api/chat.js')).default;
  fake.tables.settings = [{ id: 1, daily_targets: {}, goals: {}, strategy: 'S', style_rules: 'R' }];
  fake.tables.posts = [{ id: 1, platform: 'tiktok', status: 'draft', title: 'Test', created_at: new Date().toISOString() }];
});

test('chat kræver login', async () => {
  const r = await call(chat, { method: 'POST', headers: { authorization: 'Bearer forkert' }, body: { message_id: 1 } });
  assert.equal(r.statusCode, 401);
});

test('begge svarer live og bruger værktøjerne', async () => {
  fake.tables.messages = [{ id: 500, sender: 'priess', recipient: 'both', body: 'Hvad står der i dag?', read_by: ['priess'], created_at: new Date().toISOString() }];
  const r = await call(chat, { method: 'POST', headers: { authorization: 'Bearer user-token' }, body: { message_id: 500 } });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const replies = fake.tables.messages.filter((m) => m.reply_to === 500);
  assert.deepEqual(replies.map((m) => [m.sender, m.body]).sort(), [['chatgpt', 'Hej fra ChatGPT'], ['claude', 'Hej fra Claude']]);
  assert.equal(seen.claude[0].model, 'claude-opus-5-5');
  assert.ok(!seen.claude[0].tools.some((t) => t.name === 'send_message'));
  assert.equal(seen.claude[1].messages.at(-1).content[0].type, 'tool_result');
  assert.equal(seen.openai[1].previous_response_id, 'r1');
  assert.equal(seen.openai[1].input[0].type, 'function_call_output');
  assert.match(seen.openai[1].input[0].output, /Test/);
  assert.deepEqual([...fake.tables.messages.find((m) => m.id === 500).read_by], ['priess']); // bliver ulæst til agenternes egne kørsler
});

test('uden nøgle svarer agenten pænt, at den mangler', async () => {
  delete process.env.OPENAI_API_KEY;
  fake.tables.messages.push({ id: 600, sender: 'priess', recipient: 'chatgpt', body: 'Hej', read_by: [], created_at: new Date().toISOString() });
  await call(chat, { method: 'POST', headers: { authorization: 'Bearer user-token' }, body: { message_id: 600 } });
  assert.match(fake.tables.messages.find((m) => m.reply_to === 600).body, /OPENAI_API_KEY mangler/);
});
