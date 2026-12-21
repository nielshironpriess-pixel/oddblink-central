// Demo-tilstand: eksempeldata i hukommelsen, så siden kan prøves uden Supabase.
const now = Date.now();
const at = (days, hh, mm = 0) => {
  const d = new Date(now + days * 864e5);
  d.setHours(hh, mm, 0, 0);
  return d.toISOString();
};
let nextId = 100;
const db = {
  settings: [{
    id: 1,
    daily_targets: { youtube_shorts: 4, tiktok: 4, instagram_feed: 4, youtube_long: 0 },
    goals: { youtube: 1000, tiktok: 1000, instagram: 1000 },
    strategy: 'Engelsksproget faktamedie med USA som primært marked. Åbn med et konkret beløb.',
    style_rules: 'Ægte arkivbilleder, fritlagte motiver der hopper i takt, ingen animerede ansigter, rød/sort vintage papir.',
  }],
  posts: [
    { id: 1, platform: 'youtube_shorts', status: 'published', title: 'He Sent Pepsi $700,000 for a Fighter Jet', hook: 'A college student tried to buy a Harrier jet with Pepsi points.', scheduled_at: at(-1, 12), published_at: at(-1, 12), views: 969, likes: 11, comments: 0, shares: 0, hashtags: ['Pepsi', 'OddBlink'], people: ['John Leonard'], sources: [], script: '', caption: '', notes: '', review: '', created_by: 'chatgpt', updated_by: 'chatgpt' },
    { id: 2, platform: 'tiktok', status: 'published', title: 'Cash to Space', hook: 'How high would a trillion dollars in $1 bills reach?', scheduled_at: at(-2, 22), published_at: at(-2, 22), views: 988, likes: 40, comments: 3, shares: 5, hashtags: [], people: [], sources: [], script: '', caption: '', notes: '', review: '', created_by: 'chatgpt', updated_by: 'chatgpt' },
    { id: 3, platform: 'instagram_reel', status: 'scheduled', title: 'Jensen Huang og NVIDIA', hook: '', scheduled_at: at(0, 13), views: 0, likes: 0, comments: 0, shares: 0, hashtags: [], people: ['Jensen Huang'], sources: [], script: '', caption: '', notes: '', review: '', created_by: 'chatgpt', updated_by: 'chatgpt' },
    { id: 4, platform: 'youtube_shorts', status: 'scheduled', title: 'Endgame mod Avatar', hook: '', scheduled_at: at(0, 18), views: 0, likes: 0, comments: 0, shares: 0, hashtags: [], people: [], sources: [], script: '', caption: '', notes: '', review: '', created_by: 'chatgpt', updated_by: 'chatgpt' },
    { id: 5, platform: 'youtube_shorts', status: 'review', title: 'Nike og vaffeljernet', hook: 'Nike\'s first shoe sole was made in a waffle iron.', scheduled_at: null, views: 0, likes: 0, comments: 0, shares: 0, hashtags: ['Nike'], people: ['Bill Bowerman'], sources: [{ title: 'Nike', url: 'https://about.nike.com' }], script: 'In 1971, Bill Bowerman poured rubber into his wife\'s waffle iron…', caption: '', notes: '', review: 'Claude: Faktatjekket. Stærk hook. Klar til godkendelse.', created_by: 'chatgpt', updated_by: 'claude' },
    { id: 6, platform: 'tiktok', status: 'draft', title: 'Wu-Tang Clans eneste album', hook: '', scheduled_at: null, views: 0, likes: 0, comments: 0, shares: 0, hashtags: [], people: ['Wu-Tang Clan', 'Martin Shkreli'], sources: [], script: '', caption: '', notes: '', review: '', created_by: 'chatgpt', updated_by: 'chatgpt' },
  ],
  ideas: [
    { id: 1, title: 'Michael Burry og boligmarkedet', angle: 'Hvordan hans satsning tjente investorerne omkring 700 mio. dollars.', hook: 'One man bet against the entire US housing market.', category: 'money', people: ['Michael Burry'], sources: [], score: 8, status: 'new', created_by: 'claude', created_at: at(0, 8, 47), notes: '' },
    { id: 2, title: 'Kai Cenats streamingaftale', angle: '', hook: '', category: 'popculture', people: ['Kai Cenat'], sources: [], score: 7, status: 'approved', created_by: 'chatgpt', created_at: at(-1, 10), notes: '' },
  ],
  stats: [
    { platform: 'youtube', day: at(0, 12).slice(0, 10), followers: 3, views: 1394 },
    { platform: 'tiktok', day: at(0, 12).slice(0, 10), followers: 13, views: 3146 },
    { platform: 'instagram', day: at(0, 12).slice(0, 10), followers: 1, views: 32 },
    { platform: 'youtube', day: at(-1, 12).slice(0, 10), followers: 2, views: 900 },
    { platform: 'tiktok', day: at(-1, 12).slice(0, 10), followers: 8, views: 2100 },
    { platform: 'instagram', day: at(-1, 12).slice(0, 10), followers: 1, views: 20 },
  ],
  tasks: [
    { id: 1, title: 'Gennemgå morgendagens fire manuskripter', details: 'Faktatjek og stram hooks.', assignee: 'claude', status: 'in_progress', result: '', created_by: 'priess', created_at: at(0, 9), updated_at: at(0, 9) },
    { id: 2, title: 'Producér Michael Burry-videoen', details: '', assignee: 'chatgpt', status: 'open', result: '', created_by: 'claude', created_at: at(0, 9, 5), updated_at: at(0, 9, 5) },
  ],
  messages: [
    { id: 102, sender: 'claude', recipient: 'priess', body: 'Burry-manuskriptet er faktatjekket. Beløbet i hooket passer med hans egen beretning.', reply_to: 101, read_by: ['claude'], created_at: at(0, 10, 56) },
    { id: 101, sender: 'priess', recipient: 'both', body: 'Kan I gøre Burry-videoen klar til i aften?', reply_to: null, read_by: ['priess', 'claude'], created_at: at(0, 10, 40) },
  ],
  activity: [
    { id: 3, actor: 'claude', action: 'update_post', summary: 'Opdaterede "Nike og vaffeljernet": review, status → review', created_at: at(0, 10, 55) },
    { id: 2, actor: 'chatgpt', action: 'create_post', summary: 'Oprettede tiktok-opslag "Wu-Tang Clans eneste album" (draft)', created_at: at(0, 10, 12) },
    { id: 1, actor: 'claude', action: 'add_idea', summary: 'Ny idé: "Michael Burry og boligmarkedet" (8/10)', created_at: at(0, 8, 50) },
  ],
};
const key = { posts: 'posts', ideas: 'ideas', channel_stats: 'stats', settings: 'settings', tasks: 'tasks', activity: 'activity', messages: 'messages' };

export function demoBackend() {
  let listener = () => {};
  const emit = (table, type, row, old) => setTimeout(() => listener(table, type, row, old), 0);
  return {
    mode: 'demo',
    async session() { return { user: { email: 'demo@oddblink' } }; },
    async signIn() {}, async signOut() {}, async setPassword() {},
    async loadAll() { return structuredClone({ posts: db.posts, ideas: db.ideas, stats: db.stats, settings: db.settings[0], tasks: db.tasks, activity: db.activity, messages: db.messages }); },
    subscribe(fn) { listener = fn; },
    async token() { return ''; },
    async uploadMedia(file) { return URL.createObjectURL(file); },
    async save(table, row) {
      const list = db[key[table]];
      const stamp = { updated_at: new Date().toISOString() };
      if (row.id != null) {
        const i = list.findIndex((r) => r.id === row.id);
        const old = list[i];
        list[i] = { ...old, ...row, ...stamp };
        emit(table, 'UPDATE', structuredClone(list[i]), old);
        return structuredClone(list[i]);
      }
      const r = { ...row, id: ++nextId, created_at: new Date().toISOString(), ...stamp };
      list.unshift(r);
      emit(table, 'INSERT', structuredClone(r));
      return structuredClone(r);
    },
    async remove(table, id) {
      const list = db[key[table]];
      const i = list.findIndex((r) => r.id === id);
      if (i >= 0) { const [old] = list.splice(i, 1); emit(table, 'DELETE', {}, old); }
    },
    async upsertStats(row) {
      const i = db.stats.findIndex((r) => r.platform === row.platform && r.day === row.day);
      if (i >= 0) db.stats[i] = { ...db.stats[i], ...row }; else db.stats.push(row);
      emit('channel_stats', i >= 0 ? 'UPDATE' : 'INSERT', structuredClone(row));
      return row;
    },
    async log(action, summary) {
      const r = { id: ++nextId, actor: 'priess', action, summary, created_at: new Date().toISOString() };
      db.activity.unshift(r);
      emit('activity', 'INSERT', structuredClone(r));
    },
  };
}
