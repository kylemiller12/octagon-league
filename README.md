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

- Home shows the next card, a countdown to the main card, and your three fighters.
- Draft shows the snake board. Only the manager on the clock can pick. Kyle can pick for the person on the clock, replace any slot, or undo the last pick.
- Card shows every bout, title and interim belts, confirmed or unconfirmed, and who owns each fighter.
- Live scores update for everyone as soon as a result is saved, with the points broken out per fighter. The captain's total is doubled.
- Ranks are season points. Nights won break a tie. Event history keeps each card.
- Admin covers the fight card, JSON import, results, scoring values, PINs, and the season final.

Draft order for card N starts at seat `(N − 1) mod 6` in the base order Kyle, Danton, Joseph, Austin, Jacob, Raymond, then wraps. Round 2 is reversed. Round 3 matches round 1. Each fighter can be taken once.

Scoring defaults: win 10, KO/TKO or submission +5, finish in round 1/2/3 +3/+2/+1, performance bonus +3, Fight of the Night +3 for each fighter who gets it, title-fight win +5 (interim counts), draw or no contest 2, loss 0. A decision has no finish bonus. Kyle can edit every value.

The high score wins the night once every bout has a result. A tie means more than one manager won the night. At season's end, Admin → Lock finalists takes the top two. A championship card is a three-round snake between those two, and the bracket stays on Home and Ranks.

Numbered events only. Fight Night cards are out.

## Tests

```bash
npm test
```

That checks the snake, the scoring table, the UFC 336 rosters and captains, a full 18-pick draft, a live score update over the websocket, and the season table.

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
