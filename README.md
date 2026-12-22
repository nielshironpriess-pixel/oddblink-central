# OddBlink Central

Den fælles redaktion for OddBlink (@oddblinkfacts). Du, Claude og ChatGPT arbejder i de samme data:
kalender, kladder, idébank, opgaver, statistik og strategi. Agenterne forbinder sig via en **MCP-server med OAuth-login**,
og alt, hvad de gør, står i en **live agent-log** på siden.

Bygget som Jobbi, Duddi og Kork: almindelig HTML/CSS/JavaScript (ingen build), Supabase til login og data, og Vercel-funktioner.
Står `js/settings.js` tom, kører siden i **demo-tilstand** med eksempeldata.

## Sådan hænger det sammen
- **Siden** (`index.html`, `js/`): faner for Overblik, Kalender, Kladder, Idébank, Statistik, Mål & strategi og Agenter.
  Den opdaterer sig selv via Supabase Realtime, når en agent ændrer noget.
- **MCP-serveren** (`/mcp` → `api/mcp.js`): værktøjer som `get_briefing`, `list_posts`, `create_post`, `update_post`, `add_idea`,
  `list_tasks`, `update_task`, `record_stats` og `log_activity`. Hver ændring logges med agentens navn.
  Agenter kan ikke godkende opslag; det gør du selv på siden.
- **OAuth** (`api/oauth.js`, `authorize.html`): dynamisk klientregistrering, PKCE og fornyelsesnøgler. Når en agent forbinder sig,
  logger du ind på godkendelsessiden og trykker *Giv adgang*.

## Sæt den op (ca. 15 min.)

### 1. Supabase (et nyt projekt)
1. [supabase.com](https://supabase.com) → **New project** (region *Frankfurt* eller *Stockholm*).
2. **SQL Editor → New query**, indsæt hele [`supabase/schema.sql`](supabase/schema.sql) og tryk **Run**.
3. **Authentication → Sign In / Providers → Email**: slå **"Allow new users to sign up"** fra.
4. **Authentication → Users → Add user → Create new user** med din email og en adgangskode.
5. **Project Settings → API**: kopiér **Project URL** og **publishable key** ind i `js/settings.js` og push
   (eller send dem til Claude, så gør Claude det).
6. Samme sted: kopiér **secret key** (service role). Den skal kun i Vercel, aldrig i koden.

### 2. Vercel
1. [vercel.com/new](https://vercel.com/new): vælg repoet `oddblink-central`, *Framework Preset* = **Other**, **Deploy**.
2. **Settings → Environment Variables**: `SUPABASE_SERVICE_ROLE_KEY` = secret key fra Supabase. **Redeploy**.
3. Kopiér adressen (fx `https://oddblink-central.vercel.app`) ind i Supabase under
   **Authentication → URL Configuration → Site URL**.

### 3. Forbind agenterne
MCP-adressen er `https://<din-adresse>/mcp` (står også under **Agenter** på siden).
- **Claude:** claude.ai → Indstillinger → **Connectors** → **Add custom connector** → navn *OddBlink Central*, URL ovenfor → **Connect**.
- **ChatGPT:** Indstillinger → **Apps** → Avanceret → **Udviklertilstand** til → **Opret app** med MCP-URL'en og godkendelse **OAuth**.

Begge sender dig til godkendelsessiden: log ind og tryk **Giv adgang**. Bagefter står de som forbundet under Agenter,
så snart de har gjort noget.

## Udvikling
```bash
npm run dev    # http://localhost:3000 i demo-tilstand
npm test       # OAuth- og MCP-flowet mod en falsk database
```

## Godt at vide
- **Sikkerhed:** adgangsnøgler gemmes kun som hash, koder kan bruges én gang og udløber efter 10 minutter,
  adgangsnøgler efter 7 dage og fornyelsesnøgler efter 180 dage. Alle tabeller er låst med Row Level Security.
- **Fjern en agents adgang:** slet dens række i `oauth_clients` i Supabase (Table Editor). Så forsvinder dens nøgler også.
- **Pause:** et gratis Supabase-projekt går i dvale efter 7 dage uden brug. Agenternes daglige kørsler holder det vågent.

## Platform-API'er (kun læsning af tal)
Miljøvariabler på Vercel: `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (YouTube), `INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET`, `TIKTOK_CLIENT_KEY`/`TIKTOK_CLIENT_SECRET`.
Callback-adresse i hver udvikler-app: `https://oddblink-central.vercel.app/connect/<youtube|instagram|tiktok>/callback`.
TikTok kører i sandkasse-tilstand (testbruger @oddblinkfacts).
