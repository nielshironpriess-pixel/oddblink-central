// OAuth 2.1 til MCP-serveren, så Claude og ChatGPT kan forbinde sig med login i stedet for en nøgle.
// Adresserne (se vercel.json):
//   /.well-known/oauth-protected-resource      → ?step=resource
//   /.well-known/oauth-authorization-server    → ?step=metadata (også openid-configuration)
//   /oauth/register   (POST, dynamisk klientregistrering)      → ?step=register
//   /authorize        (siden authorize.html, hvor du logger ind og godkender)
//   /api/oauth?step=client   (GET, navnet på klienten, til godkendelsessiden)
//   /api/oauth?step=approve  (POST fra godkendelsessiden, med dit login)
//   /oauth/token      (POST, kode → adgangsnøgle, og fornyelse) → ?step=token
import { db, body, bearer, baseUrl, cors, sha256, randomToken, whoAmI, clip, actorOf } from './_lib.js';

const ACCESS_TTL = 60 * 60 * 24 * 7; // 7 dage
const REFRESH_TTL = 60 * 60 * 24 * 180; // 180 dage
const CODE_TTL = 10 * 60;

const okRedirect = (u) => {
  try {
    const x = new URL(u);
    if (x.protocol === 'https:') return true;
    return x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname);
  } catch { return false; }
};

function oauthError(res, status, error, description) {
  res.status(status).json({ error, error_description: description });
}

export function resourceMetadata(base) {
  return {
    resource: `${base}/mcp`,
    authorization_servers: [base],
    bearer_methods_supported: ['header'],
    scopes_supported: ['oddblink'],
    resource_name: 'OddBlink Central',
  };
}

function serverMetadata(base) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: ['oddblink'],
  };
}

async function register(req, res) {
  const b = body(req);
  const uris = [].concat(b.redirect_uris || []).map(String).filter(Boolean);
  if (!uris.length || uris.length > 10 || !uris.every(okRedirect)) {
    return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris skal være https-adresser');
  }
  const client = {
    client_id: `ob_${randomToken(16)}`,
    client_name: clip(b.client_name || 'Agent', 100),
    redirect_uris: uris.map((u) => clip(u, 800)),
  };
  await db().insert('oauth_clients', client);
  res.status(201).json({
    ...client,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  });
}

async function clientInfo(req, res) {
  const c = await db().one(`oauth_clients?client_id=eq.${encodeURIComponent(String(req.query.client_id || ''))}&select=client_id,client_name,redirect_uris`);
  if (!c) return res.status(404).json({ error: 'Ukendt agent. Prøv at forbinde forfra.' });
  res.status(200).json({ client_name: c.client_name });
}

// Godkendelsessiden sender dit login med; så laves en engangskode, og agenten sendes tilbage
async function approve(req, res) {
  const userId = await whoAmI(bearer(req));
  if (!userId) return res.status(401).json({ error: 'Log ind først' });
  const b = body(req);
  const q = db();
  const c = await q.one(`oauth_clients?client_id=eq.${encodeURIComponent(String(b.client_id || ''))}&select=*`);
  if (!c) return res.status(400).json({ error: 'Ukendt agent' });
  const redirect = String(b.redirect_uri || '');
  if (!c.redirect_uris.includes(redirect)) return res.status(400).json({ error: 'Adressen agenten vil sendes tilbage til, passer ikke' });
  const back = new URL(redirect);
  if (b.state) back.searchParams.set('state', String(b.state));
  if (b.deny) {
    back.searchParams.set('error', 'access_denied');
    return res.status(200).json({ redirect: back.href });
  }
  if (b.code_challenge_method && b.code_challenge_method !== 'S256') return res.status(400).json({ error: 'Kun PKCE S256 understøttes' });
  if (!b.code_challenge) return res.status(400).json({ error: 'Mangler PKCE code_challenge' });
  const code = randomToken(32);
  await q.insert('oauth_codes', {
    code_hash: sha256(code),
    client_id: c.client_id,
    user_id: userId,
    redirect_uri: redirect,
    code_challenge: clip(b.code_challenge, 200),
    expires_at: new Date(Date.now() + CODE_TTL * 1000).toISOString(),
  });
  const actor = actorOf(c.client_name);
  await q.insert('activity', { actor, action: 'connected', summary: `${actor === 'chatgpt' ? 'ChatGPT' : actor === 'claude' ? 'Claude' : actor} er forbundet til Centralen` }).catch(() => {});
  back.searchParams.set('code', code);
  res.status(200).json({ redirect: back.href });
}

async function issue(q, clientId, userId) {
  const access = randomToken(32);
  const refresh = randomToken(32);
  const now = Date.now();
  await q.insert('oauth_tokens', { token_hash: sha256(access), kind: 'access', client_id: clientId, user_id: userId, expires_at: new Date(now + ACCESS_TTL * 1000).toISOString() });
  await q.insert('oauth_tokens', { token_hash: sha256(refresh), kind: 'refresh', client_id: clientId, user_id: userId, expires_at: new Date(now + REFRESH_TTL * 1000).toISOString() });
  // Ryd op i udløbne nøgler og koder
  const nowIso = new Date(now).toISOString();
  await q.del(`oauth_tokens?expires_at=lt.${nowIso}`).catch(() => {});
  await q.del(`oauth_codes?expires_at=lt.${nowIso}`).catch(() => {});
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: 'oddblink' };
}

function clientIdOf(req, b) {
  const basic = String(req.headers.authorization || '').match(/^Basic\s+(.+)$/i);
  if (basic) {
    const [id] = Buffer.from(basic[1], 'base64').toString().split(':');
    return decodeURIComponent(id || '');
  }
  return String(b.client_id || '');
}

async function token(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const b = body(req);
  const q = db();
  const clientId = clientIdOf(req, b);
  if (b.grant_type === 'authorization_code') {
    const row = await q.one(`oauth_codes?code_hash=eq.${sha256(b.code || '')}&select=*`);
    if (!row) return oauthError(res, 400, 'invalid_grant', 'Koden er ukendt eller brugt');
    await q.del(`oauth_codes?code_hash=eq.${row.code_hash}`); // engangskode
    if (new Date(row.expires_at) < new Date()) return oauthError(res, 400, 'invalid_grant', 'Koden er udløbet');
    if (clientId && clientId !== row.client_id) return oauthError(res, 400, 'invalid_grant', 'Forkert klient');
    if (b.redirect_uri && b.redirect_uri !== row.redirect_uri) return oauthError(res, 400, 'invalid_grant', 'Forkert redirect_uri');
    if (sha256(b.code_verifier || '') !== row.code_challenge) return oauthError(res, 400, 'invalid_grant', 'PKCE-tjekket fejlede');
    return res.status(200).json(await issue(q, row.client_id, row.user_id));
  }
  if (b.grant_type === 'refresh_token') {
    const row = await q.one(`oauth_tokens?token_hash=eq.${sha256(b.refresh_token || '')}&kind=eq.refresh&select=*`);
    if (!row || new Date(row.expires_at) < new Date()) return oauthError(res, 400, 'invalid_grant', 'Fornyelsesnøglen er ugyldig');
    if (clientId && clientId !== row.client_id) return oauthError(res, 400, 'invalid_grant', 'Forkert klient');
    await q.del(`oauth_tokens?token_hash=eq.${row.token_hash}`); // ny fornyelsesnøgle hver gang
    return res.status(200).json(await issue(q, row.client_id, row.user_id));
  }
  return oauthError(res, 400, 'unsupported_grant_type', 'Kun authorization_code og refresh_token');
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  const base = baseUrl(req);
  try {
    switch (req.query.step) {
      case 'resource': return res.status(200).json(resourceMetadata(base));
      case 'metadata': return res.status(200).json(serverMetadata(base));
      case 'register': return req.method === 'POST' ? await register(req, res) : res.status(405).end();
      case 'client': return await clientInfo(req, res);
      case 'approve': return req.method === 'POST' ? await approve(req, res) : res.status(405).end();
      case 'token': return req.method === 'POST' ? await token(req, res) : res.status(405).end();
      default: return res.status(404).json({ error: 'not_found' });
    }
  } catch (e) {
    console.error('oauth', req.query.step, e);
    return oauthError(res, 500, 'server_error', 'Der skete en fejl på serveren');
  }
}
