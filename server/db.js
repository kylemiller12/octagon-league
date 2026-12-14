import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { resolveDraftPlan } from "./draft.js";
import { defaultDraftAt } from "./time.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL,
  pin_is_default INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  final_status TEXT NOT NULL DEFAULT 'not_set',
  finalist_1_id INTEGER,
  finalist_2_id INTEGER,
  champion_id INTEGER,
  final_event_id INTEGER
);
CREATE TABLE IF NOT EXISTS events (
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
  captains_locked INTEGER NOT NULL DEFAULT 0,
  draft_seed TEXT,
  draft_order TEXT,
  draft_at TEXT
);
CREATE TABLE IF NOT EXISTS bouts (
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
CREATE TABLE IF NOT EXISTS picks (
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

const txStore = new AsyncLocalStorage();

export async function openDatabase({ url, authToken, file } = {}) {
  if (url) {
    if (!authToken) {
      throw new Error("TURSO_AUTH_TOKEN is required when TURSO_DATABASE_URL is set.");
    }
    const client = createClient({ url, authToken });
    await migrate(client, false);
    return client;
  }
  if (!file) throw new Error("A database file or Turso URL is required.");
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const client = createClient({ url: `file:${file}` });
  await migrate(client, file !== ":memory:");
  return client;
}

async function migrate(client, wal) {
  try {
    await client.execute("PRAGMA foreign_keys = ON");
  } catch {
    /* remote libSQL may ignore connection pragmas */
  }
  if (wal) {
    try {
      await client.execute("PRAGMA journal_mode = WAL");
    } catch {
      /* not every libSQL file build accepts this */
    }
  }
  for (const statement of SCHEMA.split(";").map((part) => part.trim()).filter(Boolean)) {
    await client.execute(statement);
  }
  await ensureColumns(client, "events", [
    ["draft_seed", "TEXT"],
    ["draft_order", "TEXT"],
    ["draft_at", "TEXT"],
  ]);
}

async function ensureColumns(client, table, columns) {
  const info = await client.execute(`PRAGMA table_info(${table})`);
  const names = new Set(info.rows.map((row) => row.name ?? row[1]));
  for (const [name, type] of columns) {
    if (names.has(name)) continue;
    await client.execute(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
}

export async function transaction(client, fn) {
  const tx = await client.transaction("write");
  try {
    const result = await txStore.run(tx, fn);
    await tx.commit();
    return result;
  } catch (error) {
    try {
      await tx.rollback();
    } catch {
      /* already closed */
    }
    throw error;
  }
}

async function exec(client, sql, args = []) {
  const db = txStore.getStore() || client;
  return db.execute({
    sql,
    args: args.map((value) => (value === undefined ? null : value)),
  });
}

function plainRows(result) {
  return result.rows.map((row) => {
    const obj = {};
    for (const [key, value] of Object.entries(row)) {
      obj[key] = typeof value === "bigint" ? Number(value) : value;
    }
    return obj;
  });
}

async function all(client, sql, args) {
  return plainRows(await exec(client, sql, args));
}

async function get(client, sql, args) {
  return (await all(client, sql, args))[0];
}

function insertId(result) {
  return Number(result.lastInsertRowid);
}

export function createRepo(client) {
  async function draftFieldsForInsert(row) {
    let draftSeed = row.draft_seed ?? null;
    let draftOrder = row.draft_order ?? null;
    const draftAt = row.draft_at === undefined ? defaultDraftAt(row.event_date) : row.draft_at;
    if (!row.is_championship && !draftOrder) {
      const players = await all(client, "SELECT * FROM players ORDER BY sort_order, id");
      const plan = resolveDraftPlan(players, { seed: draftSeed });
      draftSeed = plan.draft_seed;
      draftOrder = plan.draft_order;
    }
    return { draft_seed: draftSeed, draft_order: draftOrder, draft_at: draftAt };
  }

  async function updateRow(table, id, fields, allowed) {
    const keys = Object.keys(fields).filter((key) => allowed.has(key));
    if (!keys.length) return;
    const sql = `UPDATE ${table} SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE id = ?`;
    await exec(client, sql, [...keys.map((key) => fields[key]), id]);
  }

  return {
    db: client,
    async playerCount() {
      const row = await get(client, "SELECT COUNT(*) AS n FROM players");
      return Number(row?.n || 0);
    },
    getPlayers() {
      return all(client, "SELECT * FROM players ORDER BY sort_order, id");
    },
    getPlayer(id) {
      return get(client, "SELECT * FROM players WHERE id = ?", [id]);
    },
    getPlayerByName(name) {
      return get(client, "SELECT * FROM players WHERE name = ? COLLATE NOCASE", [name]);
    },
    async insertPlayer(row) {
      const result = await exec(
        client,
        `INSERT INTO players (name, pin_hash, is_admin, sort_order, pin_is_default)
         VALUES (?, ?, ?, ?, ?)`,
        [row.name, row.pin_hash, row.is_admin, row.sort_order, row.pin_is_default],
      );
      return insertId(result);
    },
    updatePin(id, pinHash) {
      return exec(client, "UPDATE players SET pin_hash = ?, pin_is_default = 0 WHERE id = ?", [pinHash, id]);
    },
    async getSettings() {
      const row = await get(client, "SELECT data FROM settings WHERE id = 1");
      return row ? JSON.parse(row.data) : null;
    },
    saveSettings(data) {
      return exec(
        client,
        "INSERT INTO settings (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
        [JSON.stringify(data)],
      );
    },
    async getMeta() {
      return (
        (await get(client, "SELECT * FROM meta WHERE id = 1")) || {
          id: 1,
          final_status: "not_set",
          finalist_1_id: null,
          finalist_2_id: null,
          champion_id: null,
          final_event_id: null,
        }
      );
    },
    async ensureMeta() {
      if (!(await get(client, "SELECT id FROM meta WHERE id = 1"))) {
        await exec(
          client,
          `INSERT INTO meta (id, final_status, finalist_1_id, finalist_2_id, champion_id, final_event_id)
           VALUES (1, 'not_set', NULL, NULL, NULL, NULL)`,
        );
      }
    },
    updateMeta(fields) {
      return updateRow(
        "meta",
        1,
        fields,
        new Set(["final_status", "finalist_1_id", "finalist_2_id", "champion_id", "final_event_id"]),
      );
    },
    listEvents() {
      return all(client, "SELECT * FROM events ORDER BY league_number, id");
    },
    getEvent(id) {
      return get(client, "SELECT * FROM events WHERE id = ?", [id]);
    },
    getEventBySlug(slug) {
      return get(client, "SELECT * FROM events WHERE slug = ?", [slug]);
    },
    getEventByNumber(number) {
      return get(client, "SELECT * FROM events WHERE league_number = ?", [number]);
    },
    async insertEvent(row) {
      const draft = await draftFieldsForInsert(row);
      const result = await exec(
        client,
        `INSERT INTO events (
          league_number, slug, name, event_date, venue, early_prelims, prelims_time,
          main_card_time, starts_at, phase, card_notes, sources, is_championship, captains_locked,
          draft_seed, draft_order, draft_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.league_number,
          row.slug,
          row.name,
          row.event_date,
          row.venue ?? null,
          row.early_prelims ?? null,
          row.prelims_time ?? null,
          row.main_card_time ?? null,
          row.starts_at ?? null,
          row.phase,
          row.card_notes ?? null,
          row.sources ?? null,
          row.is_championship ? 1 : 0,
          row.captains_locked ? 1 : 0,
          draft.draft_seed,
          draft.draft_order,
          draft.draft_at,
        ],
      );
      return insertId(result);
    },
    updateEvent(id, fields) {
      return updateRow(
        "events",
        id,
        fields,
        new Set([
          "league_number",
          "slug",
          "name",
          "event_date",
          "venue",
          "early_prelims",
          "prelims_time",
          "main_card_time",
          "starts_at",
          "phase",
          "card_notes",
          "sources",
          "is_championship",
          "captains_locked",
          "draft_seed",
          "draft_order",
          "draft_at",
        ]),
      );
    },
    async fillEmptyDraft(id, fields) {
      if (fields.draft_order) {
        await exec(
          client,
          `UPDATE events
           SET draft_seed = COALESCE(draft_seed, ?), draft_order = ?
           WHERE id = ? AND draft_order IS NULL`,
          [fields.draft_seed ?? null, fields.draft_order, id],
        );
      } else if (fields.draft_seed) {
        await exec(
          client,
          "UPDATE events SET draft_seed = ? WHERE id = ? AND draft_seed IS NULL",
          [fields.draft_seed, id],
        );
      }
      if (fields.draft_at) {
        await exec(
          client,
          "UPDATE events SET draft_at = ? WHERE id = ? AND draft_at IS NULL",
          [fields.draft_at, id],
        );
      }
    },
    listBouts() {
      return all(client, "SELECT * FROM bouts ORDER BY event_id, bout_order, id");
    },
    getBout(id) {
      return get(client, "SELECT * FROM bouts WHERE id = ?", [id]);
    },
    async insertBout(row) {
      const result = await exec(
        client,
        `INSERT INTO bouts (
          event_id, bout_order, external_id, segment, weight_class, title_type,
          fighter_a, fighter_b, note, confirmed
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.event_id,
          row.bout_order,
          row.external_id ?? null,
          row.segment,
          row.weight_class,
          row.title_type ?? null,
          row.fighter_a,
          row.fighter_b,
          row.note ?? null,
          row.confirmed ? 1 : 0,
        ],
      );
      return insertId(result);
    },
    updateBout(id, fields) {
      return updateRow(
        "bouts",
        id,
        fields,
        new Set([
          "bout_order",
          "external_id",
          "segment",
          "weight_class",
          "title_type",
          "fighter_a",
          "fighter_b",
          "note",
          "confirmed",
          "winner",
          "method",
          "finish_round",
          "bonus_a_performance",
          "bonus_a_fotn",
          "bonus_b_performance",
          "bonus_b_fotn",
        ]),
      );
    },
    deleteBout(id) {
      return exec(client, "DELETE FROM bouts WHERE id = ?", [id]);
    },
    listPicks() {
      return all(client, "SELECT * FROM picks ORDER BY event_id, pick_number");
    },
    picksForEvent(eventId) {
      return all(client, "SELECT * FROM picks WHERE event_id = ? ORDER BY pick_number", [eventId]);
    },
    async insertPick(row) {
      const result = await exec(
        client,
        `INSERT INTO picks (
          event_id, player_id, bout_id, side, fighter_name, round, pick_number, is_captain
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.event_id,
          row.player_id,
          row.bout_id,
          row.side,
          row.fighter_name,
          row.round,
          row.pick_number,
          row.is_captain ? 1 : 0,
        ],
      );
      return insertId(result);
    },
    updatePick(id, fields) {
      return updateRow(
        "picks",
        id,
        fields,
        new Set(["player_id", "bout_id", "side", "fighter_name", "round", "pick_number", "is_captain"]),
      );
    },
    deletePick(id) {
      return exec(client, "DELETE FROM picks WHERE id = ?", [id]);
    },
    deletePicksForEvent(eventId) {
      return exec(client, "DELETE FROM picks WHERE event_id = ?", [eventId]);
    },
    clearCaptains(eventId) {
      return exec(client, "UPDATE picks SET is_captain = 0 WHERE event_id = ?", [eventId]);
    },
    renameFighter(boutId, side, name) {
      return exec(client, "UPDATE picks SET fighter_name = ? WHERE bout_id = ? AND side = ?", [name, boutId, side]);
    },
  };
}
