import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket } from "ws";
import { DEFAULT_PINS } from "../server/auth.js";
import { createApp, ROOT } from "../server/app.js";
import { draftSlots, seededShuffle } from "../server/draft.js";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";

const TEAMS = {
  Kyle: ["Joshua Van", "Vlasto Čepo", "José Montanha"],
  Danton: ["Michael Morales", "Sean Clancy Jr.", "RJ Harris"],
  Joseph: ["Gable Steveson", "Louis Lee Scott", "Tanner Boser"],
  Austin: ["Manel Kape", "Terrance Chatman", "Cam Nelson"],
  Jacob: ["Carlos Prates", "Lance Gibson Jr.", "Julien Leblanc"],
  Raymond: ["Tresean Gore", "Serhiy Sidey", "Michael Johnson"],
};

const CAPTAINS = {
  Kyle: "Joshua Van",
  Danton: "Michael Morales",
  Joseph: "Gable Steveson",
  Austin: "Manel Kape",
  Jacob: "Lance Gibson Jr.",
  Raymond: "Tresean Gore",
};

test("seed, live draft, and scoring", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "octagon-"));
  const app = createApp({
    dbPath: path.join(dir, "octagon.sqlite"),
    seedPath: path.join(ROOT, "data", "league.json"),
    sessionSecret: "test-secret",
  });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;

  async function call(urlPath, { method = "GET", cookie, body } = {}) {
    const res = await fetch(base + urlPath, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    const setCookie = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    return { status: res.status, data, cookie: setCookie.map((row) => row.split(";")[0]).join("; ") };
  }

  try {
    const options = await call("/api/options");
    assert.deepEqual(options.data.players, ["Kyle", "Danton", "Joseph", "Austin", "Jacob", "Raymond"]);
    assert.equal(options.data.app, "Octagon League");

    const bad = await call("/api/login", { method: "POST", body: { name: "Kyle", pin: "0000" } });
    assert.equal(bad.status, 401);

    const kyle = await call("/api/login", { method: "POST", body: { name: "Kyle", pin: DEFAULT_PINS.Kyle } });
    assert.equal(kyle.status, 200);
    assert.equal(kyle.data.me.isAdmin, true);
    const state = await call("/api/state", { cookie: kyle.cookie });
    assert.equal(JSON.stringify(state.data).includes("pin_hash"), false);
    assert.equal(JSON.stringify(state.data).includes("scrypt"), false);

    const event = state.data.board.events[0];
    assert.equal(event.name, "UFC 336: Van vs. Kape");
    assert.equal(event.leagueNumber, 1);
    assert.equal(event.phase, "ready");
    assert.equal(event.draft.status, "complete");
    assert.equal(event.draft.onTheClock, null);
    assert.equal(event.captainsLocked, true);
    assert.equal(event.startsAt, "2027-01-31T01:00:00.000Z");
    assert.equal(event.bouts.length, 11);
    assert.equal(event.bouts.filter((bout) => !bout.confirmed).length, 2);
    assert.equal(event.bouts[0].titleType, "Championship");
    assert.equal(event.bouts[1].titleType, "Interim championship");
    assert.equal(event.bouts.find((bout) => bout.fighterA === "RJ Harris").confirmed, false);
    assert.equal(event.bouts.find((bout) => bout.fighterA === "Alice Ardelean").confirmed, false);

    const order = draftSlots(1, state.data.board.players.map((player, index) => ({
      id: player.id,
      name: player.name,
      sort_order: index,
    }))).map((slot) => slot.playerName);
    assert.deepEqual(event.draft.slots.map((slot) => slot.playerName), order);
    assert.equal(event.draft.seed, null);
    assert.deepEqual(event.draft.order, ["Kyle", "Danton", "Joseph", "Austin", "Jacob", "Raymond"]);

    for (const [name, fighters] of Object.entries(TEAMS)) {
      const roster = event.draft.slots.filter((slot) => slot.playerName === name);
      assert.deepEqual(roster.map((slot) => slot.fighter), fighters);
      assert.deepEqual(roster.filter((slot) => slot.isCaptain).map((slot) => slot.fighter), [CAPTAINS[name]]);
    }
    assert.deepEqual(
      state.data.board.standings.map((row) => [row.name, row.points, row.eventsWon, row.eventsPlayed]),
      Object.keys(TEAMS).map((name) => [name, 0, 0, 0]),
    );

    const danton = await call("/api/login", { method: "POST", body: { name: "Danton", pin: DEFAULT_PINS.Danton } });
    assert.equal(danton.data.me.isAdmin, false);
    const denied = await call("/api/admin/settings", {
      method: "PUT",
      cookie: danton.cookie,
      body: state.data.board.settings,
    });
    assert.equal(denied.status, 403);

    const created = await call("/api/admin/events", {
      method: "POST",
      cookie: kyle.cookie,
      body: {
        name: "UFC 337: Test Card",
        leagueNumber: 2,
        eventDate: "2027-03-06",
        venue: "T-Mobile Arena, Las Vegas",
        mainCardTime: "7:00 PM CT",
        prelimsTime: "5:00 PM CT",
        earlyPrelims: "3:00 PM CT",
      },
    });
    assert.equal(created.status, 200);
    const eventId = created.data.id;
    let scheduled = created.data.board.events.find((row) => row.id === eventId);
    for (let i = 1; i <= 10; i += 1) {
      const added = await call(`/api/admin/events/${eventId}/bouts`, {
        method: "POST",
        cookie: kyle.cookie,
        body: {
          fighterA: `Alpha ${i}`,
          fighterB: `Bravo ${i}`,
          weightClass: "Lightweight",
          segment: i < 6 ? "Main card" : "Prelims",
          titleType: i === 1 ? "Championship" : "none",
          confirmed: i !== 10,
        },
      });
      assert.equal(added.status, 200, added.data.error);
      scheduled = added.data.board.events.find((row) => row.id === eventId);
    }
    assert.equal(scheduled.draft.status, "scheduled");
    assert.equal(scheduled.draftAt, "2027-03-06T01:00:00.000Z");
    assert.match(scheduled.draft.seed, /^[0-9a-f]{32}$/);
    assert.deepEqual(
      scheduled.draft.order,
      seededShuffle(created.data.board.players.map((player) => player.name), scheduled.draft.seed),
    );

    const tooSoon = await call(`/api/events/${eventId}/pick`, {
      method: "POST",
      cookie: kyle.cookie,
      body: { boutId: scheduled.bouts[0].id, side: "a" },
    });
    assert.equal(tooSoon.status, 400);
    assert.match(tooSoon.data.error, /not open yet/);

    const opened = await call(`/api/admin/events/${eventId}/start-draft`, { method: "POST", cookie: kyle.cookie });
    const openedEvent = opened.data.board.events.find((row) => row.id === eventId);
    assert.equal(openedEvent.draft.status, "open");
    assert.equal(openedEvent.draft.onTheClock.playerName, scheduled.draft.order[0]);
    assert.equal(openedEvent.draft.seed, scheduled.draft.seed);

    const joseph = await call("/api/login", { method: "POST", body: { name: "Joseph", pin: DEFAULT_PINS.Joseph } });
    const otherCookie = openedEvent.draft.onTheClock.playerName === "Joseph" ? danton.cookie : joseph.cookie;
    const early = await call(`/api/events/${eventId}/pick`, {
      method: "POST",
      cookie: otherCookie,
      body: { boutId: openedEvent.bouts[0].id, side: "a" },
    });
    assert.equal(early.status, 403);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: danton.cookie } });
    const seen = [];
    ws.on("message", (raw) => seen.push(JSON.parse(raw.toString())));
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });

    let board = opened.data.board;
    const sessions = {
      Kyle: kyle.cookie,
      Danton: danton.cookie,
      Joseph: joseph.cookie,
      Austin: (await call("/api/login", { method: "POST", body: { name: "Austin", pin: DEFAULT_PINS.Austin } })).cookie,
      Jacob: (await call("/api/login", { method: "POST", body: { name: "Jacob", pin: DEFAULT_PINS.Jacob } })).cookie,
      Raymond: (await call("/api/login", { method: "POST", body: { name: "Raymond", pin: DEFAULT_PINS.Raymond } })).cookie,
    };
    for (let n = 0; n < 18; n += 1) {
      const live = board.events.find((row) => row.id === eventId);
      const clock = live.draft.onTheClock;
      const bout = live.bouts.find((row) => !row.ownerA || !row.ownerB);
      const side = bout.ownerA ? "b" : "a";
      const picked = await call(`/api/events/${eventId}/pick`, {
        method: "POST",
        cookie: sessions[clock.playerName],
        body: { boutId: bout.id, side },
      });
      assert.equal(picked.status, 200, picked.data.error);
      board = picked.data.board;
    }
    const drafted = board.events.find((row) => row.id === eventId);
    assert.equal(drafted.draft.status, "complete");
    assert.equal(drafted.phase, "captains");
    assert.ok(seen.length > 1);

    for (const score of drafted.scores) {
      const captain = score.fighters[0];
      const named = await call(`/api/events/${eventId}/captain`, {
        method: "POST",
        cookie: sessions[score.name],
        body: { pickNumber: drafted.draft.slots.find((slot) => slot.fighter === captain.fighter).pick },
      });
      assert.equal(named.status, 200, named.data.error);
      board = named.data.board;
    }
    assert.equal(board.events.find((row) => row.id === eventId).phase, "ready");

    const card = board.events.find((row) => row.id === eventId);
    const titleBout = card.bouts[0];
    const owner = titleBout.ownerA;
    const result = await call(`/api/admin/bouts/${titleBout.id}/result`, {
      method: "PUT",
      cookie: kyle.cookie,
      body: {
        winner: "a",
        method: "ko_tko",
        finishRound: 1,
        bonusAFotn: true,
        bonusBFotn: true,
      },
    });
    assert.equal(result.status, 200, result.data.error);
    const scored = result.data.board.events.find((row) => row.id === eventId);
    const ownerScore = scored.scores.find((row) => row.playerId === owner.playerId);
    const fighterScore = ownerScore.fighters.find((row) => row.fighter === titleBout.fighterA);
    const raw = 10 + 5 + 3 + 5 + 3;
    assert.equal(fighterScore.total, raw * (owner.isCaptain ? 2 : 1));
    assert.ok(fighterScore.lines.some((line) => line.label === "Title win" && line.points === 5));
    assert.ok(fighterScore.lines.some((line) => line.label === "Fight of the Night"));
    const loser = scored.scores.flatMap((row) => row.fighters).find((row) => row.fighter === titleBout.fighterB);
    assert.equal(loser.total, 3 * (loser.isCaptain ? 2 : 1));
    assert.equal(scored.phase, "live");
    assert.equal(scored.night.complete, false);
    assert.equal(result.data.board.standings.reduce((sum, row) => sum + row.eventsWon, 0), 0);

    for (const bout of scored.bouts.slice(1)) {
      const saved = await call(`/api/admin/bouts/${bout.id}/result`, {
        method: "PUT",
        cookie: kyle.cookie,
        body: { winner: "a", method: "decision" },
      });
      assert.equal(saved.status, 200, saved.data.error);
      board = saved.data.board;
    }
    const done = board.events.find((row) => row.id === eventId);
    assert.equal(done.night.complete, true);
    assert.ok(done.night.leaders.length >= 1);
    const closed = await call(`/api/admin/events/${eventId}/finalize`, { method: "POST", cookie: kyle.cookie });
    assert.equal(closed.data.board.events.find((row) => row.id === eventId).phase, "final");
    const won = closed.data.board.standings.reduce((sum, row) => sum + row.eventsWon, 0);
    assert.equal(won, done.night.leaders.length);
    assert.ok(closed.data.board.standings.every((row) => row.eventsPlayed === 1));
    assert.equal(closed.data.board.events[0].scores.every((row) => row.points === 0), true);

    const finals = await call("/api/admin/finalists", { method: "POST", cookie: kyle.cookie });
    assert.equal(finals.data.board.final.status, "set");
    assert.equal(finals.data.board.final.finalists.length, 2);
    const champ = await call("/api/admin/champion", {
      method: "PUT",
      cookie: kyle.cookie,
      body: { playerId: finals.data.board.final.finalists[0].playerId },
    });
    assert.equal(champ.data.board.final.champion.name, finals.data.board.final.finalists[0].name);

    ws.close();
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an empty database is seeded once", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "octagon-again-"));
  const dbPath = path.join(dir, "octagon.sqlite");
  const options = {
    dbPath,
    seedPath: path.join(ROOT, "data", "league.json"),
    sessionSecret: "test-secret",
  };
  const first = createApp(options);
  await first.ready;
  await first.close();
  const second = createApp(options);
  await second.ready;
  await new Promise((resolve) => second.server.listen(0, "127.0.0.1", resolve));
  const port = second.server.address().port;
  try {
    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal((await health.json()).storage, "file");
    const login = await fetch(`http://127.0.0.1:${port}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Kyle", pin: DEFAULT_PINS.Kyle }),
    });
    const cookie = login.headers.getSetCookie()[0].split(";")[0];
    const state = await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { Cookie: cookie } });
    const body = await state.json();
    assert.equal(body.board.players.length, 6);
    assert.equal(body.board.events.length, 1);
    assert.equal(body.board.events[0].name, "UFC 336: Van vs. Kape");
    assert.equal(body.board.events[0].draft.status, "complete");
    assert.equal(body.board.standings.every((row) => row.points === 0), true);
  } finally {
    await second.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
