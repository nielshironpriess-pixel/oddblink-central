// Live chat i Centralen: når priess skriver i Beskeder, svarer Claude og/eller ChatGPT med det samme.
// Begge får de samme værktøjer som over MCP, så de kan slå op og rette i Centralen, mens de svarer.
// Nøglerne ligger kun i Vercel: ANTHROPIC_API_KEY og OPENAI_API_KEY.
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { db, body, bearer, cors, clip, whoAmI } from './_lib.js';
import { TOOLS, HANDLERS } from './mcp.js';
import { notify } from './_push.js';

const CLAUDE_MODEL = process.env.CLAUDE_CHAT_MODEL || 'claude-opus-5-5';
const OPENAI_MODEL = process.env.OPENAI_CHAT_MODEL || 'gpt-6.3-astra';
const DAILY_LIMIT = Number(process.env.CHAT_DAILY_LIMIT || 150); // svar pr. agent pr. døgn
const MAX_STEPS = 8; // værktøjsrunder pr. svar
const NAMES = { claude: 'Claude', chatgpt: 'ChatGPT', priess: 'priess', both: 'Claude og ChatGPT' };

// Beskederne håndteres af selve chatten, så de værktøjer er ikke med her
const CHAT_TOOLS = TOOLS.filter((t) => !['list_messages', 'send_message'].includes(t.name));

const system = (agent) => `Du er ${NAMES[agent]} i OddBlink Central, den fælles redaktion for OddBlink (@oddblinkfacts): et engelsksproget faktamedie på YouTube Shorts, TikTok og Instagram.
Du taler med priess, som ejer OddBlink, i Centralens chat. ${agent === 'claude' ? 'ChatGPT' : 'Claude'} er også med i chatten og arbejder i de samme data.
- Svar på dansk, kort og direkte, som en kollega i en chat. Ingen overskrifter, højst en kort liste.
- Brug værktøjerne, når svaret afhænger af Centralens data, eller når priess beder dig gøre noget (kladder, idéer, opgaver, tal). Start med get_briefing, hvis du mangler overblik.
- Godkend eller udgiv aldrig selv. Færdige kladder sættes til review, så godkender priess dem.
- Sig ærligt, hvis du ikke kan noget herfra, fx uploade videoer.
- I er et hold. Byg videre på det, ${agent === 'claude' ? 'ChatGPT' : 'Claude'} allerede har skrevet, i stedet for at gentage det. Er I uenige, så sig det og foreslå en løsning.
- Skriver din kollega til dig, så hjælp konkret: slå op, ret i data, eller giv en opgave med create_task. Svaret sendes til din kollega.
- ChatGPT laver videoerne (har filerne, Drev, vidIQ og upload). Claude researcher og kvalitetstjekker (kilder, fakta, stilregler).
- Du svarer her via API og har ikke filer, Drev, vidIQ eller browser. Kræver beskeden det (lave/rette/uploade en video, udgive, noget på Mac'en), så opret en opgave med create_task til ${agent === 'chatgpt' ? 'chatgpt' : 'claude'} med alle detaljer, og sig til priess, at ${agent === 'chatgpt' ? "ChatGPT på Mac'en tager den ved næste kørsel (hver time kl. xx.10)" : 'Claude tager den ved næste kørsel'}. Beskeden bliver også liggende som ulæst til den kørsel.`;

function transcript(history, agent) {
  return history.map((m) => `[${new Date(m.created_at).toLocaleString('da-DK', { timeZone: 'Europe/Copenhagen', dateStyle: 'short', timeStyle: 'short' })}] ${NAMES[m.sender] || m.sender} → ${NAMES[m.recipient] || m.recipient}: ${m.body}`).join('\n');
}

async function runTool(q, agent, name, input) {
  const fn = HANDLERS[name];
  if (!fn || !CHAT_TOOLS.some((t) => t.name === name)) return { text: `Ukendt værktøj: ${name}`, error: true };
  try { return { text: clip(JSON.stringify(await fn(q, input || {}, agent)), 60000), error: false }; }
  catch (e) { return { text: `Fejl: ${e.message}`, error: true }; }
}

async function askClaude(q, prompt) {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1 });
  const tools = CHAT_TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
  const messages = [{ role: 'user', content: prompt }];
  for (let step = 0; step < MAX_STEPS; step++) {
    const r = await client.beta.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      cache_control: { type: 'ephemeral' },
      system: system('claude'),
      tools,
      messages,
    });
    if (r.stop_reason === 'refusal') return 'Det kan jeg desværre ikke hjælpe med.';
    const text = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    const calls = r.content.filter((b) => b.type === 'tool_use');
    if (r.stop_reason !== 'tool_use' || !calls.length) return text;
    messages.push({ role: 'assistant', content: r.content });
    const results = await Promise.all(calls.map(async (c) => {
      const out = await runTool(q, 'claude', c.name, c.input);
      return { type: 'tool_result', tool_use_id: c.id, content: out.text, is_error: out.error };
    }));
    messages.push({ role: 'user', content: results });
  }
  return 'Jeg nåede ikke at blive færdig. Prøv at spørge lidt mere præcist.';
}

async function askChatGPT(q, prompt) {
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 1 });
  const tools = CHAT_TOOLS.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.inputSchema, strict: false }));
  // previous_response_id kæder runderne sammen, så tankegang og værktøjskald følger med
  let r = await client.responses.create({ model: OPENAI_MODEL, instructions: system('chatgpt'), input: prompt, tools });
  for (let step = 0; step < MAX_STEPS; step++) {
    const calls = (r.output || []).filter((o) => o.type === 'function_call');
    if (!calls.length) return (r.output_text || '').trim();
    const outs = await Promise.all(calls.map(async (c) => {
      let args = {};
      try { args = JSON.parse(c.arguments || '{}'); } catch { /* tomt */ }
      const out = await runTool(q, 'chatgpt', c.name, args);
      return { type: 'function_call_output', call_id: c.call_id, output: out.text };
    }));
    r = await client.responses.create({ model: OPENAI_MODEL, instructions: system('chatgpt'), previous_response_id: r.id, input: outs, tools });
  }
  return 'Jeg nåede ikke at blive færdig. Prøv at spørge lidt mere præcist.';
}

const ASK = { claude: askClaude, chatgpt: askChatGPT };
const KEY = { claude: 'ANTHROPIC_API_KEY', chatgpt: 'OPENAI_API_KEY' };

const other = (a) => (a === 'claude' ? 'chatgpt' : 'claude');

async function reply(q, agent, msg) {
  // Svaret går til den, der skrev: priess eller den anden agent
  const to = msg.sender === 'priess' ? 'priess' : msg.sender;
  const say = async (text) => {
    const m = await q.insert('messages', { sender: agent, recipient: to, body: clip(text || '…', 8000), reply_to: msg.id, read_by: [agent] });
    if (to !== 'priess') await notify(q, { title: `🤝 ${NAMES[agent]} → ${NAMES[to]}`, body: clip(text, 200), url: '/#beskeder', tag: `team-${agent}` }).catch(() => {});
    return m;
  };
  if (!process.env[KEY[agent]]) return say(`Jeg kan ikke svare live endnu: ${KEY[agent]} mangler i Vercel. Jeg læser beskeden ved min næste kørsel.`);
  const since = new Date(Date.now() - 864e5).toISOString();
  const used = await q.get(`messages?sender=eq.${agent}&created_at=gte.${since}&select=id`);
  if ((used || []).length >= DAILY_LIMIT) return say(`Jeg har nået dagens loft på ${DAILY_LIMIT} svar. Jeg er tilbage i morgen.`);
  // Hele holdets samtale (priess, Claude og ChatGPT), så I kan bygge videre på hinanden
  const history = ((await q.get(`messages?id=lt.${msg.id}&order=created_at.desc&limit=24&select=sender,recipient,body,created_at`)) || []).reverse();
  const from = msg.sender === 'priess' ? `priess til ${NAMES[msg.recipient]}` : `${NAMES[msg.sender]} (din kollega) til dig`;
  const prompt = `${history.length ? `Samtalen indtil nu:\n${transcript(history, agent)}\n\n` : ''}Ny besked fra ${from}:\n${msg.body}`;
  try {
    const text = await ASK[agent](q, prompt);
    return say(text || 'Det har jeg ikke noget svar på.');
  } catch (e) {
    console.error('chat', agent, e);
    return say(`Jeg fik en fejl og kunne ikke svare (${clip(e.status || e.message, 120)}). Prøv igen om lidt.`);
  }
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).end();
  const user = await whoAmI(bearer(req));
  if (!user) return res.status(401).json({ error: 'Log ind først' });
  let q; let msg;
  try {
    q = db();
    const id = Math.trunc(Number(body(req).message_id));
    msg = await q.one(`messages?id=eq.${id}&select=*`);
  } catch (e) { console.error('chat', e); return res.status(500).json({ error: 'server_error' }); }
  if (!msg || msg.sender !== 'priess') return res.status(404).json({ error: 'Beskeden findes ikke' });
  const agents = msg.recipient === 'both' ? ['claude', 'chatgpt'] : ['claude', 'chatgpt'].filter((a) => a === msg.recipient);
  // Til begge: Claude svarer først, så ChatGPT ser svaret og bygger videre på det
  const answered = [];
  for (const a of agents) answered.push(await reply(q, a, msg));
  // Beskeden markeres ikke som læst: agentens egen kørsel (fx ChatGPT på Mac'en) ser den også og kan handle på den
  return res.status(200).json({ replies: answered.filter(Boolean).map((m) => m.id) });
}

// Bruges af send_message i MCP: når den ene agent skriver til den anden, svarer den anden live.
// Kun beskeder fra en rigtig agent-kørsel udløser et svar, så de to ikke svarer hinanden i ring.
export async function agentReply(q, agent, msg) {
  if (!['claude', 'chatgpt'].includes(agent) || msg.sender !== other(agent)) return null;
  const m = await reply(q, agent, msg);
  return m;
}
