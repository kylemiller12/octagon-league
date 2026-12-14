import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createClient } from "@libsql/client";
import { hashPin, DEFAULT_PINS } from "../server/auth.js";
import { createApp, ROOT } from "../server/app.js";
import { openDatabase, createRepo } from "../server/db.js";
import { seededShuffle } from "../server/draft.js";
import { DEFAULT_SETTINGS } from "../server/scoring.js";

const OLD_SCHEMA = `
CREATE TABLE players (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL,
  pin_is_default INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL
);
CREATE TABLE meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  final_status TEXT NOT NULL DEFAULT 'not_set',
  finalist_1_id INTEGER,
  finalist_2_id INTEGER,
  champion_id INTEGER,
  final_event_id INTEGER
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  league_number INTEGER NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  event_date TEXT NOT NULL,
  venue TEXT,
  early_prelims TEXT,
  prelims_time TEXT,
  main_card_time TEXT,
  starts_at TEXT,
  phase TEXT NOT NULL,
  card_notes TEXT,
  sources TEXT,
  is_championship INTEGER NOT NULL DEFAULT 0,
  captains_locked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE bouts (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  bout_order INTEGER NOT NULL,
  external_id TEXT,
  segment TEXT NOT NULL,
  weight_class TEXT NOT NULL,
  title_type TEXT,
  fighter_a TEXT NOT NULL,
  fighter_b TEXT NOT NULL,
  note TEXT,
  confirmed INTEGER NOT NULL DEFAULT 1,
  winner TEXT,
  method TEXT,
  finish_round INTEGER,
  bonus_a_performance INTEGER NOT NULL DEFAULT 0,
  bonus_a_fotn INTEGER NOT NULL DEFAULT 0,
  bonus_b_performance INTEGER NOT NULL DEFAULT 0,
  bonus_b_fotn INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE picks (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL,
  bout_id INTEGER NOT NULL,
  side TEXT NOT NULL,
  fighter_name TEXT NOT NULL,
  round INTEGER NOT NULL,
  pick_number INTEGER NOT NULL,
  is_captain INTEGER NOT NULL DEFAULT 0,
  UNIQUE(event_id, pick_number),
  UNIQUE(event_id, bout_id, side),
  UNIQUE(event_id, fighter_name)
);
`;

test("boot adds draft columns without wiping an existing card", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "octagon-old-"));
  const dbPath = path.join(dir, "octagon.sqlite");
  const legacy = createClient({ url: `file:${dbPath}` });
  for (const statement of OLD_SCHEMA.split(";").map((part) => part.trim()).filter(Boolean)) {
    await legacy.execute(statement);
  }
  await legacy.execute({
    sql: `INSERT INTO players (name, pin_hash, is_admin, sort_order, pin_is_default) VALUES (?, ?, 1, 0, 0)`,
    args: ["Kyle", hashPin(DEFAULT_PINS.Kyle)],
  });
  await legacy.execute({
    sql: "INSERT INTO settings (id, data) VALUES (1, ?)",
    args: [JSON.stringify(DEFAULT_SETTINGS)],
  });
  await legacy.execute({
    sql: `INSERT INTO events (
      league_number, slug, name, event_date, phase, is_championship, captains_locked
    ) VALUES (1, 'ufc-336', 'UFC 336: Van vs. Kape', '2027-01-30', 'ready', 0, 1)`,
  });
  await legacy.execute({
    sql: `INSERT INTO bouts (
      event_id, bout_order, external_id, segment, weight_class, fighter_a, fighter_b, confirmed
    ) VALUES (1, 1, 'f1', 'Main card', 'Flyweight', 'Joshua Van', 'Manel Kape', 1)`,
  });
  await legacy.execute({
    sql: `INSERT INTO picks (
      event_id, player_id, bout_id, side, fighter_name, round, pick_number, is_captain
    ) VALUES (1, 1, 1, 'a', 'Joshua Van', 1, 1, 1)`,
  });
  legacy.close();

  const app = createApp({
    dbPath,
    seedPath: path.join(ROOT, "data", "league.json"),
    sessionSecret: "test-secret",
  });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const login = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Kyle", pin: DEFAULT_PINS.Kyle }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.getSetCookie()[0].split(";")[0];
    const state = await fetch(`${base}/api/state`, { headers: { Cookie: cookie } });
    const body = await state.json();
    assert.equal(body.board.players.length, 1);
    assert.equal(body.board.events.length, 1);
    assert.equal(body.board.events[0].name, "UFC 336: Van vs. Kape");
    assert.equal(body.board.events[0].draft.seed, null);
    assert.equal(body.board.events[0].draft.slots.find((slot) => slot.pick === 1).fighter, "Joshua Van");
    assert.equal(body.board.events[0].draft.slots.find((slot) => slot.pick === 1).isCaptain, true);
  } finally {
    await app.close();
  }

  const migrated = await openDatabase({ file: dbPath });
  const repo = createRepo(migrated);
  const event = await repo.getEventByNumber(1);
  assert.equal(event.draft_order, null);
  assert.equal(event.draft_seed, null);
  assert.equal(event.name, "UFC 336: Van vs. Kape");
  const picks = await repo.picksForEvent(event.id);
  assert.equal(picks.length, 1);
  assert.equal(picks[0].fighter_name, "Joshua Van");
  const info = await migrated.execute("PRAGMA table_info(events)");
  const columns = new Set(info.rows.map((row) => row.name));
  assert.equal(columns.has("draft_seed"), true);
  assert.equal(columns.has("draft_order"), true);
  assert.equal(columns.has("draft_at"), true);
  migrated.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a direct insert is filled on boot and then stays put", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "octagon-direct-"));
  const dbPath = path.join(dir, "octagon.sqlite");
  const options = {
    dbPath,
    seedPath: path.join(ROOT, "data", "league.json"),
    sessionSecret: "test-secret",
  };
  const first = createApp(options);
  await first.ready;
  await first.close();

  const client = createClient({ url: `file:${dbPath}` });
  await client.execute(`INSERT INTO events (
    league_number, slug, name, event_date, phase, is_championship, captains_locked
  ) VALUES (8, 'direct-card', 'UFC 344: Direct', '2027-05-08', 'setup', 0, 0)`);
  client.close();

  async function readDirect() {
    const app = createApp(options);
    await app.ready;
    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    try {
      const login = await fetch(`${base}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Kyle", pin: DEFAULT_PINS.Kyle }),
      });
      const cookie = login.headers.getSetCookie()[0].split(";")[0];
      const state = await fetch(`${base}/api/state`, { headers: { Cookie: cookie } });
      const body = await state.json();
      const legacy = body.board.events.find((row) => row.leagueNumber === 1);
      const event = body.board.events.find((row) => row.leagueNumber === 8);
      return { legacy, event, players: body.board.players.map((player) => player.name) };
    } finally {
      await app.close();
    }
  }

  const filled = await readDirect();
  assert.equal(filled.legacy.name, "UFC 336: Van vs. Kape");
  assert.equal(filled.legacy.draft.seed, null);
  assert.deepEqual(filled.legacy.draft.order, ["Kyle", "Danton", "Joseph", "Austin", "Jacob", "Raymond"]);
  assert.equal(filled.event.name, "UFC 344: Direct");
  assert.equal(filled.event.draftAt, "2027-05-08T00:00:00.000Z");
  assert.match(filled.event.draft.seed, /^[0-9a-f]{32}$/);
  assert.deepEqual(filled.event.draft.order, seededShuffle(filled.players, filled.event.draft.seed));
  assert.equal(new Set(filled.event.draft.order).size, 6);

  const again = await readDirect();
  assert.equal(again.event.draft.seed, filled.event.draft.seed);
  assert.deepEqual(again.event.draft.order, filled.event.draft.order);
  assert.equal(again.legacy.draft.slots.filter((slot) => slot.fighter).length, 18);
  fs.rmSync(dir, { recursive: true, force: true });
});
