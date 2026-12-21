// Data: Supabase (login, database og realtime), eller demo-data, når settings.js står tom.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './settings.js';

export const TABLES = ['posts', 'ideas', 'channel_stats', 'settings', 'tasks', 'activity', 'messages'];
const DK = { 'Invalid login credentials': 'Forkert email eller adgangskode', 'Email not confirmed': 'Din email er ikke bekræftet endnu' };

export async function makeBackend() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return (await import('./demo.js')).demoBackend();
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.3/+esm');
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });
  const ok = ({ data, error }) => { if (error) throw new Error(DK[error.message] || error.message); return data; };
  let channel = null;
  return {
    mode: 'supabase',
    async session() { return (await sb.auth.getSession()).data.session; },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async signOut() { if (channel) sb.removeChannel(channel); await sb.auth.signOut(); },
    async setPassword(password) { ok(await sb.auth.updateUser({ password })); },
    async loadAll() {
      const since = new Date(Date.now() - 1000 * 60 * 60 * 24 * 120).toISOString().slice(0, 10);
      const [posts, ideas, stats, settings, tasks, activity, messages] = await Promise.all([
        sb.from('posts').select('*').order('scheduled_at', { ascending: true, nullsFirst: false }).limit(1000),
        sb.from('ideas').select('*').order('created_at', { ascending: false }).limit(500),
        sb.from('channel_stats').select('*').gte('day', since).order('day'),
        sb.from('settings').select('*').eq('id', 1).maybeSingle(),
        sb.from('tasks').select('*').order('created_at', { ascending: false }).limit(200),
        sb.from('activity').select('*').order('created_at', { ascending: false }).limit(200),
        sb.from('messages').select('*').order('created_at', { ascending: false }).limit(300),
      ]);
      if (settings.error && /relation|schema cache/i.test(settings.error.message)) throw new Error('Databasen mangler. Kør supabase/schema.sql i Supabase → SQL Editor');
      return { posts: ok(posts), ideas: ok(ideas), stats: ok(stats), settings: ok(settings) || {}, tasks: ok(tasks), activity: ok(activity), messages: messages.error ? [] : messages.data };
    },
    subscribe(onChange) {
      if (channel) sb.removeChannel(channel);
      channel = sb.channel('central');
      for (const table of TABLES) channel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => onChange(table, p.eventType, p.new, p.old));
      channel.subscribe();
    },
    async save(table, row) {
      const { id, ...rest } = row;
      const stamp = ['posts', 'ideas', 'tasks', 'settings'].includes(table) ? { updated_at: new Date().toISOString() } : {};
      if (table === 'posts' || table === 'settings') stamp.updated_by = 'priess';
      if (id != null) return ok(await sb.from(table).update({ ...rest, ...stamp }).eq('id', id).select().single());
      return ok(await sb.from(table).insert({ ...rest, ...stamp }).select().single());
    },
    async token() { return (await sb.auth.getSession()).data.session?.access_token || ''; },
    async uploadMedia(file) {
      const ext = (file.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
      const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
      ok(await sb.storage.from('media').upload(path, file, { contentType: file.type || 'video/mp4', upsert: false }));
      return sb.storage.from('media').getPublicUrl(path).data.publicUrl;
    },
    async remove(table, id) { ok(await sb.from(table).delete().eq('id', id)); },
    async upsertStats(row) { return ok(await sb.from('channel_stats').upsert({ ...row, updated_by: 'priess', updated_at: new Date().toISOString() }).select().single()); },
    async log(action, summary, ref_type = null, ref_id = null) { await sb.from('activity').insert({ actor: 'priess', action, summary, ref_type, ref_id }); },
  };
}
