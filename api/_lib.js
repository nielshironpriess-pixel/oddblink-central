// Fælles hjælpere til serverfunktionerne (filer der starter med _ bliver ikke selv til en adresse på Vercel).
import { createHash, randomBytes } from 'node:crypto';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../js/settings.js';

const URL_ = process.env.SUPABASE_URL || SUPABASE_URL;
const ANON = process.env.SUPABASE_ANON_KEY || SUPABASE_ANON_KEY;

export const clip = (s, n) => String(s ?? '').slice(0, n);
export const sha256 = (s) => createHash('sha256').update(String(s)).digest('base64url');
export const randomToken = (n = 32) => randomBytes(n).toString('base64url');
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Copenhagen' }); // YYYY-MM-DD

// Den offentlige adresse, fx https://oddblink-central.vercel.app (PUBLIC_URL i Vercel vinder, ellers værtsnavnet)
export function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0];
  return `${proto}://${host}`;
}

export function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const s = typeof req.body === 'string' ? req.body : '';
  if (!s) return {};
  if (/^\s*[{[]/.test(s)) return JSON.parse(s);
  return Object.fromEntries(new URLSearchParams(s));
}
export const bearer = (req) => String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();

// Supabase REST med service-nøglen (kun på serveren). Adgangen styres af MCP- og OAuth-koden selv.
export function db() {
  const svc = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (!URL_ || !svc) throw new Error('Serveren mangler SUPABASE_URL eller SUPABASE_SERVICE_ROLE_KEY');
  // Ny "sb_secret_"-nøgle sendes kun som apikey; en gammel service_role-JWT også som Bearer
  const h = { apikey: svc, ...(svc.startsWith('sb_') ? {} : { Authorization: `Bearer ${svc}` }), 'Content-Type': 'application/json' };
  const call = async (path, init = {}) => {
    const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...h, ...(init.headers || {}) } });
    if (!r.ok) throw new Error(`Database ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  };
  return {
    get: (path) => call(path),
    async one(path) { return (await call(path))?.[0] || null; },
    insert: async (table, row) => (await call(table, { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) }))?.[0],
    upsert: async (table, row, on) => (await call(`${table}?on_conflict=${on}`, { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(row) })),
    patch: async (path, row) => (await call(path, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) }))?.[0] || null,
    del: (path) => call(path, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }),
  };
}

// Hvem er logget ind (bruges af godkendelsessiden til OAuth)
export async function whoAmI(token) {
  if (!token) return null;
  const r = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${token}` } }).catch(() => null);
  return r && r.ok ? (await r.json()).id : null;
}

export function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID');
  res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, Mcp-Session-Id');
}

// Navnet på agenten ud fra det navn, klienten registrerede sig med
export function actorOf(clientName) {
  const n = String(clientName || '').toLowerCase();
  if (n.includes('claude') || n.includes('anthropic')) return 'claude';
  if (n.includes('chatgpt') || n.includes('openai')) return 'chatgpt';
  return clip(n.replace(/[^a-z0-9 _-]/g, '').trim() || 'agent', 40);
}

// Et engangs-link, som en agent kan uploade en videofil til (Supabase Storage, bøtten "media"), plus den offentlige adresse
export async function signedUpload(path) {
  const svc = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  const h = { apikey: svc, ...(svc.startsWith('sb_') ? {} : { Authorization: `Bearer ${svc}` }), 'Content-Type': 'application/json' };
  const r = await fetch(`${URL_}/storage/v1/object/upload/sign/media/${path}`, { method: 'POST', headers: h, body: '{}' });
  if (!r.ok) throw new Error(`Storage ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const { url } = await r.json();
  return { upload_url: `${URL_}/storage/v1${url}`, public_url: `${URL_}/storage/v1/object/public/media/${path}` };
}

// Hent en video/et billede fra et link (fx Google Drev, delt med "alle med linket") og læg den i Centralens bøtte "media"
export const driveId = (u) => String(u || '').match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([\w-]{10,})/)?.[1] || null;
export async function importMedia(url, path) {
  const id = driveId(url);
  const src = id ? `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` : url;
  if (!/^https:\/\//.test(src)) throw new Error('Linket skal være https');
  const r = await fetch(src, { redirect: 'follow' });
  const type = (r.headers.get('content-type') || '').split(';')[0].trim();
  if (!r.ok || !/^(video|image)\//.test(type)) {
    throw new Error(id ? 'Google Drev gav ikke adgang til filen. Filen (eller mappen) skal deles som "Alle med linket kan se".' : `Linket gav ikke en video eller et billede (${r.status} ${type || 'ukendt'})`);
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 200 * 1024 * 1024) throw new Error('Filen er større end 200 MB');
  const ext = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[type] || 'bin';
  const full = `${path}.${ext}`;
  const svc = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  const h = { apikey: svc, ...(svc.startsWith('sb_') ? {} : { Authorization: `Bearer ${svc}` }), 'Content-Type': type, 'x-upsert': 'true' };
  const up = await fetch(`${URL_}/storage/v1/object/media/${full}`, { method: 'POST', headers: h, body: buf });
  if (!up.ok) throw new Error(`Storage ${up.status}: ${(await up.text()).slice(0, 200)}`);
  return { public_url: `${URL_}/storage/v1/object/public/media/${full}`, bytes: buf.length, type };
}
