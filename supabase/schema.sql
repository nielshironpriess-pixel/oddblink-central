-- OddBlink Central: database, adgangsregler og realtime.
-- Kør hele filen i Supabase → SQL Editor → New query → Run. Kan køres flere gange.
--
-- Brug et NYT Supabase-projekt. Alle der kan logge ind, kan se og ændre alt,
-- så slå "Allow new users to sign up" fra og invitér kun dig selv.
--
-- Agenterne (Claude og ChatGPT) skriver aldrig direkte i databasen. De bruger MCP-serveren i /api/mcp,
-- som kører med service-nøglen på Vercel, og hver ændring de laver, skrives i activity-loggen.

-- ---------- Opslag: kladder, planlagte og udgivne ----------
create table if not exists public.posts (
  id bigint generated always as identity primary key,
  platform text not null check (platform in ('youtube_shorts', 'tiktok', 'instagram_feed', 'instagram_reel', 'instagram_story', 'youtube_long')),
  status text not null default 'draft' check (status in ('draft', 'review', 'approved', 'scheduled', 'published', 'rejected')),
  title text not null default '' check (char_length(title) <= 300),
  hook text not null default '' check (char_length(hook) <= 1000),
  script text not null default '' check (char_length(script) <= 20000),
  caption text not null default '' check (char_length(caption) <= 5000),
  hashtags text[] not null default '{}',
  people text[] not null default '{}',
  sources jsonb not null default '[]',
  media_url text not null default '' check (char_length(media_url) <= 1000),
  post_url text not null default '' check (char_length(post_url) <= 1000),
  scheduled_at timestamptz,
  published_at timestamptz,
  views int not null default 0,
  likes int not null default 0,
  comments int not null default 0,
  shares int not null default 0,
  notes text not null default '' check (char_length(notes) <= 5000),
  review text not null default '' check (char_length(review) <= 10000),
  idea_id bigint,
  created_by text not null default 'priess',
  updated_by text not null default 'priess',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists posts_sched on public.posts (scheduled_at);
create index if not exists posts_status on public.posts (status);

-- ---------- Idébank ----------
create table if not exists public.ideas (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 1 and 300),
  angle text not null default '' check (char_length(angle) <= 3000),
  hook text not null default '' check (char_length(hook) <= 1000),
  category text not null default '' check (char_length(category) <= 60),
  people text[] not null default '{}',
  sources jsonb not null default '[]',
  score int check (score between 1 and 10),
  status text not null default 'new' check (status in ('new', 'approved', 'in_production', 'used', 'rejected')),
  notes text not null default '' check (char_length(notes) <= 3000),
  created_by text not null default 'priess',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- Kanalstatistik pr. dag ----------
create table if not exists public.channel_stats (
  platform text not null check (platform in ('youtube', 'tiktok', 'instagram')),
  day date not null,
  followers int,
  views int,
  updated_by text not null default 'priess',
  updated_at timestamptz not null default now(),
  primary key (platform, day)
);

-- ---------- Indstillinger: dagsmål, mål, strategi og stilregler (én række) ----------
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  daily_targets jsonb not null default '{"youtube_shorts":4,"tiktok":4,"instagram_feed":4,"youtube_long":0}',
  goals jsonb not null default '{"youtube":1000,"tiktok":1000,"instagram":1000}',
  strategy text not null default '' check (char_length(strategy) <= 10000),
  style_rules text not null default '' check (char_length(style_rules) <= 10000),
  updated_by text not null default 'priess',
  updated_at timestamptz not null default now()
);
insert into public.settings (id, strategy, style_rules) values (1,
  'OddBlink er et internationalt faktamedie på naturligt amerikansk engelsk med USA som primært marked (50 % USA, 15 % UK, 10 % Canada, 10 % Australien, 15 % resten). Prioritér historier, folk vil sende til deres venner: penge, brands, tech, popkultur, sport, musik og absurde forretningsbeslutninger. Åbn med et konkret beløb eller tal. Mål fastholdelse, delinger og nye følgere pr. 1.000 visninger, og justér ugentligt.',
  'Ægte arkivbilleder af de personer, steder og ting der nævnes (ikke AI-genererede), fritlagt med diskret kilde i hjørnet. Animér aldrig ansigter: det fritlagte billede hopper i takt med beatet. Rød, sort og vintage papirtekstur. Teksten i "Cash to Space"-stilen. Hurtig fortællerstemme uden unødvendige pauser, lidt dødt rum, ingen PowerPoint-overgange. Engelske captions og 3-5 målrettede hashtags. Instagram-feedet er kun til seriøse nyhedsopslag; faktavideoer kun som Reels.')
on conflict (id) do nothing;

-- ---------- Opgaver til agenterne ----------
create table if not exists public.tasks (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 1 and 300),
  details text not null default '' check (char_length(details) <= 5000),
  assignee text not null default 'any' check (assignee in ('claude', 'chatgpt', 'any', 'priess')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'done', 'blocked')),
  result text not null default '' check (char_length(result) <= 10000),
  created_by text not null default 'priess',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- Agent-log: hvem gjorde hvad ----------
create table if not exists public.activity (
  id bigint generated always as identity primary key,
  actor text not null check (char_length(actor) <= 40),
  action text not null check (char_length(action) <= 60),
  summary text not null default '' check (char_length(summary) <= 2000),
  ref_type text,
  ref_id bigint,
  created_at timestamptz not null default now()
);
create index if not exists activity_time on public.activity (created_at desc);

-- ---------- Beskeder mellem dig, Claude og ChatGPT ----------
create table if not exists public.messages (
  id bigint generated always as identity primary key,
  sender text not null check (sender in ('priess', 'claude', 'chatgpt')),
  recipient text not null check (recipient in ('priess', 'claude', 'chatgpt', 'both')),
  body text not null check (char_length(body) between 1 and 8000),
  reply_to bigint,
  read_by text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists messages_time on public.messages (created_at desc);

-- ---------- OAuth til MCP (kun serveren med service-nøglen kan læse dem) ----------
create table if not exists public.oauth_clients (
  client_id text primary key,
  client_name text not null default '',
  redirect_uris text[] not null default '{}',
  created_at timestamptz not null default now()
);
create table if not exists public.oauth_codes (
  code_hash text primary key,
  client_id text not null references public.oauth_clients(client_id) on delete cascade,
  user_id uuid not null,
  redirect_uri text not null,
  code_challenge text not null,
  expires_at timestamptz not null
);
create table if not exists public.oauth_tokens (
  token_hash text primary key,
  kind text not null check (kind in ('access', 'refresh')),
  client_id text not null references public.oauth_clients(client_id) on delete cascade,
  user_id uuid not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- ---------- Adgangsregler ----------
do $$
declare t text;
begin
  foreach t in array array['posts', 'ideas', 'channel_stats', 'settings', 'tasks', 'activity', 'messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "logged in" on public.%I', t);
    execute format('create policy "logged in" on public.%I for all to authenticated using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
  foreach t in array array['oauth_clients', 'oauth_codes', 'oauth_tokens'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
-- Serveren (service-nøglen) skal kunne læse og skrive alt
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ---------- Realtime: siden opdaterer sig selv, når en agent ændrer noget ----------
do $$
declare t text;
begin
  foreach t in array array['posts', 'ideas', 'channel_stats', 'settings', 'tasks', 'activity', 'messages'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------- Videoer: offentlig bucket, kun du (logget ind) kan uploade ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 524288000, array['video/mp4','video/quicktime','video/webm','video/x-m4v','image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "media upload" on storage.objects;
create policy "media upload" on storage.objects for insert to authenticated with check (bucket_id = 'media');
drop policy if exists "media read" on storage.objects;
create policy "media read" on storage.objects for select to authenticated using (bucket_id = 'media');

-- Push-notifikationer: tilmeldte enheder og serverens VAPID-nøgler (kun serveren, via service-nøglen)
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  user_id uuid,
  device text,
  created_at timestamptz not null default now()
);
create table if not exists public.app_secrets (
  key text primary key,
  value jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
alter table public.app_secrets enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
revoke all on public.app_secrets from anon, authenticated;

-- 22/12: fastholdelse fra YouTube Analytics (blev og så = engagedViews/views; gennemsnitlig visningsprocent)
alter table public.posts add column if not exists stayed_pct numeric;
alter table public.posts add column if not exists avg_view_pct numeric;

-- ---------- Centralen poster selv (22/12) ----------
alter table public.posts add column if not exists autopost boolean not null default false;
alter table public.posts add column if not exists publish_state text check (publish_state in ('uploading','done','private','inbox','error'));
alter table public.posts add column if not exists publish_error text;
alter table public.settings add column if not exists autopost jsonb not null default '{"youtube":false,"tiktok":false,"tiktok_mode":"inbox"}';
-- Tidsplan: hvert 5. minut kalder databasen /api/publish med en hemmelig nøgle, som kun serveren kender
create extension if not exists pg_cron;
create extension if not exists pg_net;
insert into public.app_secrets (key, value) values ('cron_key', jsonb_build_object('key', encode(gen_random_bytes(24), 'hex'))) on conflict (key) do nothing;
select cron.schedule('oddblink-publish', '*/5 * * * *', $$
  select net.http_post(url := 'https://oddblink-central.vercel.app/api/publish',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select value->>'key' from public.app_secrets where key = 'cron_key')),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$$);
alter table public.posts add column if not exists publish_ref text;
