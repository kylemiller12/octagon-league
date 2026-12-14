# Octagon League

A private six-manager fantasy league. Everyone shares one database, and every phone updates live when a pick, captain, or result changes.

Managers: Kyle (commissioner), Danton, Joseph, Austin, Jacob, Raymond.

The first card is already loaded: **UFC 336: Van vs. Kape**, January 30, 2027, Scotiabank Arena, Toronto. The draft is complete, captains are set, and every manager starts at 0 points. Future numbered cards use the live draft.

## Run it

Requires Node.js 22 or newer.

```bash
npm install
npm run build
npm start
```

Open http://127.0.0.1:8787

With no Turso variables set, the database file is `data/octagon.sqlite`. It is created and seeded on the first boot. Delete that file to seed again from `data/league.json`. If `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are set, the app uses that Turso database instead, and seeds it only when it has no managers yet.

## Sign in

Pick a name, then enter the PIN. Kyle can change every PIN under Admin. Do that before you share the link. Starter PINs:

| Manager | PIN | Role |
| --- | --- | --- |
| Kyle | 3360 | Commissioner |
| Danton | 3361 | Manager |
| Joseph | 3362 | Manager |
| Austin | 3363 | Manager |
| Jacob | 3364 | Manager |
| Raymond | 3365 | Manager |

Set `SESSION_SECRET` to a long random string before anyone else uses the app. The app warns on boot if it is missing in production.

## What you can do

- Home shows the next card, a countdown to the draft, a countdown to the main card, and your three fighters.
- Draft shows the snake board, the round-1 order, and the seed that produced it. Only the manager on the clock can pick, and only once the draft time has arrived. Kyle can pick for the person on the clock, replace any slot, or undo the last pick.
- Card shows every bout, title and interim belts, confirmed or unconfirmed, and who owns each fighter.
- Live scores update for everyone as soon as a result is saved, with the points broken out per fighter. The captain's total is doubled.
- Ranks are season points. Nights won break a tie. Event history keeps each card.
- Admin covers the fight card, JSON import, results, scoring values, PINs, and the season final.

Each new card gets its own draft. The draft time defaults to 7:00 PM America/Chicago on the day before the event date. Home and Draft count down to it. Nobody can pick before that time. Kyle can start the draft early, or change the draft time, under Admin. Once the time arrives the manager on the clock picks, the same way as a live draft. UFC 336 is already drafted, so the clock does not apply to it.

The round-1 order is random for every card after UFC 336. It is drawn when the card is created and stored on the event, so it does not move on its own. Round 2 is that order reversed. Round 3 matches round 1. Each fighter can be taken once. Kyle can reshuffle under Admin until the first pick. After that the order is locked. UFC 336 keeps the original order Kyle, Danton, Joseph, Austin, Jacob, Raymond. A season final is still a three-round snake between the top two, not a six-manager shuffle.

The seed on the Draft screen proves the order. It is 32 hex characters from 16 random bytes, unless a card was imported with a seed of its own. Anyone can rebuild round 1 from that seed:

1. Start with the base order, managers sorted by `sort_order` (Kyle, Danton, Joseph, Austin, Jacob, Raymond).
2. Shuffle that list with Fisher-Yates. For `i` from `n - 1` down to `1`, swap index `i` with an index `j` chosen uniformly from `0` through `i`.
3. Draw `j` from SHA-256, not from `Math.random`. The message is the UTF-8 string `octagon-league-draft-v1`, a newline, the seed, a newline, and a decimal counter. The counter starts at 0 and increases by one for every hash, including draws that are thrown out. The first four bytes of the digest are a big-endian unsigned 32-bit integer. For a limit of `i + 1`, reject values at or above `floor(2^32 / limit) * limit`, then `j` is the value modulo `limit`.

The same seed and the same base order always produce the same round 1. A JSON import that already includes both an order and a seed keeps them, and the import is rejected if the order is not the shuffle of that seed. UFC 336 was saved with its order and no seed. That order is kept, and it is the original rotation, not a new draw.

Scoring defaults: win 10, KO/TKO or submission +5, finish in round 1/2/3 +3/+2/+1, performance bonus +3, Fight of the Night +3 for each fighter who gets it, title-fight win +5 (interim counts), draw or no contest 2, loss 0. A decision has no finish bonus. Kyle can edit every value.

The high score wins the night once every bout has a result. A tie means more than one manager won the night. At season's end, Admin → Lock finalists takes the top two. A championship card is a three-round snake between those two, and the bracket stays on Home and Ranks.

Numbered events only. Fight Night cards are out.

## Tests

```bash
npm test
```

That checks the snake, the seeded shuffle, the draft-time gate, the scoring table, the UFC 336 rosters and captains, a full 18-pick draft, a live score update over the websocket, and the season table.

## Adding a card directly

A scheduled job can insert the next card into Turso without calling the app. Write the event, its bouts, `draft_seed`, `draft_order`, and `draft_at` in one pass. The app reads those columns. It does not draw again.

`draft_seed` is the exact string shown on the Draft screen. `draft_order` is a JSON array of the six manager names, or their player ids, in round-1 order. That array has to equal the shuffle above. Names are matched ignoring case. `draft_at` is the UTC instant when picks open. For the default, use 7:00 PM America/Chicago on the calendar day before `event_date`. March 6, 2027 is still on standard time, so the night before is `2027-03-06T01:00:00.000Z` (March 5, 7:00 PM CT). After the second Sunday in March the same wall time is five hours behind UTC, so July 18, 2027 drafts at `2027-07-18T00:00:00.000Z`.

Leave `phase` as `setup`, `is_championship` as 0, and `captains_locked` as 0. `league_number` and `slug` each have to be unique. Then insert one `bouts` row per fight with that `event_id`. Do not update UFC 336 (`league_number` 1). Its draft is finished.

```sql
INSERT INTO events (
  league_number, slug, name, event_date, venue, phase,
  is_championship, captains_locked, draft_seed, draft_order, draft_at
) VALUES (
  2,
  'ufc-337',
  'UFC 337: Main Event',
  '2027-03-06',
  'T-Mobile Arena, Las Vegas',
  'setup',
  0,
  0,
  'paste-the-seed-here',
  '["Austin","Jacob","Joseph","Kyle","Danton","Raymond"]',
  '2027-03-06T01:00:00.000Z'
);
```

The order in that example is the shuffle of seed `octagon-test-seed`. Use the seed you actually drew, and the order that seed produces.

If a setup card is inserted with those columns empty, the next boot fills a seed, an order, and the default draft time, and then leaves them alone. A card that already has picks is not filled. That is why UFC 336 stays on its original order. Write the seed yourself when the draw has to be the one your script chose. The app fills only the columns that are still null, and only before the first pick.

## Deploy

Phones stay in sync through websockets on the one process that is awake. The league data lives in Turso, so a free host can sleep and still keep the draft.

Create a Turso database (the free Turso plan is enough) and copy its URL and token:

```bash
turso db create octagon-league
turso db show octagon-league --url
turso db tokens create octagon-league
```

The URL looks like `libsql://octagon-league-<org>.turso.io`. The first boot seeds UFC 336 when the database has no managers. A later boot leaves that data alone.

### This machine, or Docker

```bash
npm install
npm run build
npm start
```

That uses `data/octagon.sqlite`. To point the same process at Turso, export `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` first.

```bash
export SESSION_SECRET="$(openssl rand -hex 32)"
docker compose up --build -d
```

Compose uses the local file unless those two Turso variables are set in the environment.

### Render free web service

`render.yaml` is a free web service with no disk. It builds the Dockerfile, checks `/api/health`, generates `SESSION_SECRET`, and expects you to fill in `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in the dashboard (`sync: false`). The free instance sleeps after about 15 minutes without traffic and wakes on the next request. The first screen says “Waking up the league…” while that happens. Websockets work again once the instance is up. Render may restart a free service at any time; Turso is what keeps the league.

Render deploys from a GitHub, GitLab, or Bitbucket repository, or from a public Docker image. This repo is on Cursor Origin, which Render cannot clone. Two ways to get it onto Render:

1. Push the code yourself to a GitHub, GitLab, or Bitbucket repo you control. In Render: New → Blueprint, choose that repo, and paste the Turso URL and token when it asks. The blueprint applies `render.yaml`.
2. Build the image and push it to a public registry (Docker Hub or GHCR), then in Render create a web service from that image URL (`runtime: image`). Set `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, and `SESSION_SECRET` on the service. Render’s proxy sets `PORT`; the process already listens on it.

Do not expect a Blueprint sync from `origin.cursor.com`. Render will not see this remote until the code is on one of the git hosts above, or the image is already in a registry.

### Fly.io

The same two Turso variables replace the volume. `fly secrets set TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... SESSION_SECRET=...` and `fly deploy`. `fly.toml` still has a volume if you would rather keep the local file and skip Turso.
