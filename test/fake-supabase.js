// En lille, falsk udgave af Supabase REST (PostgREST) i hukommelsen, nok til at teste OAuth- og MCP-koden.
// Understøtter de filtre koden bruger: eq, in, gte, lt, ilike, order, limit, select og on_conflict.
// Standardværdier fra schema.sql, som en rigtig database selv sætter
const DEFAULTS = { tasks: { status: 'open', result: '' }, posts: { status: 'draft' }, ideas: { status: 'new' } };

export function fakeSupabase({ users = { 'user-token': 'user-1' } } = {}) {
  const tables = {};
  let seq = 0;
  const T = (name) => (tables[name] ||= []);
  const parseVal = (v) => decodeURIComponent(v);
  const match = (row, filters) => filters.every(([col, op, val]) => {
    const x = row[col];
    if (op === 'eq') return String(x) === val;
    if (op === 'in') return val.replace(/^\(|\)$/g, '').split(',').includes(String(x));
    if (op === 'gte') return x != null && String(x) >= val;
    if (op === 'lt') return x != null && String(x) < val;
    if (op === 'ilike') return String(x || '').toLowerCase().includes(val.replace(/\*/g, '').trim().toLowerCase());
    return true;
  });

  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const json = (status, body) => new Response(status === 204 ? null : body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/auth/v1/user') {
      const tok = String(init.headers?.Authorization || '').replace('Bearer ', '');
      return users[tok] ? json(200, { id: users[tok] }) : json(401, { msg: 'no' });
    }
    const table = u.pathname.replace('/rest/v1/', '');
    const rows = T(table);
    const filters = []; let order = null; let limit = Infinity; let select = null; let onConflict = null;
    for (const [k, v] of u.searchParams) {
      if (k === 'order') order = v; else if (k === 'limit') limit = Number(v); else if (k === 'select') select = v; else if (k === 'on_conflict') onConflict = v.split(',');
      else { const i = v.indexOf('.'); filters.push([k, v.slice(0, i), parseVal(v.slice(i + 1))]); }
    }
    const method = init.method || 'GET';
    const withJoin = (r) => {
      if (select && select.includes('oauth_clients(')) return { ...r, oauth_clients: { client_name: T('oauth_clients').find((c) => c.client_id === r.client_id)?.client_name } };
      return r;
    };
    if (method === 'GET') {
      let out = rows.filter((r) => match(r, filters));
      if (order) {
        const [col, dir] = order.split(',')[0].split('.');
        out = [...out].sort((a, b) => (String(a[col] ?? '') < String(b[col] ?? '') ? -1 : 1) * (dir === 'desc' ? -1 : 1));
      }
      return json(200, out.slice(0, limit).map(withJoin));
    }
    if (method === 'POST') {
      const body = [].concat(JSON.parse(init.body));
      const out = body.map((b) => {
        if (onConflict) {
          const i = rows.findIndex((r) => onConflict.every((c) => r[c] === b[c]));
          if (i >= 0) { rows[i] = { ...rows[i], ...b }; return rows[i]; }
        }
        const r = { ...(table === 'oauth_clients' || table === 'oauth_codes' || table === 'oauth_tokens' || table === 'channel_stats' ? {} : { id: ++seq }), created_at: new Date().toISOString(), ...(DEFAULTS[table] || {}), ...b };
        rows.push(r);
        return r;
      });
      return json(201, out);
    }
    if (method === 'PATCH') {
      const patch = JSON.parse(init.body);
      const out = [];
      rows.forEach((r, i) => { if (match(r, filters)) { rows[i] = { ...r, ...patch }; out.push(rows[i]); } });
      return json(200, out);
    }
    if (method === 'DELETE') {
      for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], filters)) rows.splice(i, 1);
      return json(204);
    }
    return json(405, {});
  };
  return { fetchImpl, tables };
}

// Minimal udgave af Vercels req/res
export function call(handler, { method = 'GET', query = {}, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200, headers: {}, body: undefined,
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; resolve(this); return this; },
      end() { resolve(this); return this; },
    };
    const req = { method, query, headers: { host: 'central.test', 'x-forwarded-proto': 'https', ...headers }, body };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}
