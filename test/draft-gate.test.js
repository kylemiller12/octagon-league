import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DEFAULT_PINS } from "../server/auth.js";
import { createApp, ROOT } from "../server/app.js";
import { seededShuffle } from "../server/draft.js";

function appOptions(dir) {
  return {
    dbPath: path.join(dir, "octagon.sqlite"),
    seedPath: path.join(ROOT, "data", "league.json"),
    sessionSecret: "test-secret",
  };
}

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "octagon-gate-"));
  const app = createApp(appOptions(dir));
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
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
  return {
    app,
    call,
    async stop() {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("draft time blocks picks until the commissioner opens it or moves the clock", async () => {
  const { app, call, stop } = await boot();
  try {
    const kyle = await call("/api/login", { method: "POST", body: { name: "Kyle", pin: DEFAULT_PINS.Kyle } });
    const created = await call("/api/admin/events", {
      method: "POST",
      cookie: kyle.cookie,
      body: { name: "UFC 339: Gate", leagueNumber: 2, eventDate: "2027-04-10" },
    });
    assert.equal(created.status, 200, created.data.error);
    const eventId = created.data.id;
    const earlyStart = await call(`/api/admin/events/${eventId}/start-draft`, { method: "POST", cookie: kyle.cookie });
    assert.equal(earlyStart.status, 400);
    assert.match(earlyStart.data.error, /Need 18/);

    let event = created.data.board.events.find((row) => row.id === eventId);
    assert.equal(event.draftAt, "2027-04-10T00:00:00.000Z");
    const firstSeed = event.draft.seed;
    for (let i = 1; i <= 9; i += 1) {
      const added = await call(`/api/admin/events/${eventId}/bouts`, {
        method: "POST",
        cookie: kyle.cookie,
        body: { fighterA: `Red ${i}`, fighterB: `Blue ${i}`, weightClass: "Welterweight", segment: "Main card" },
      });
      assert.equal(added.status, 200, added.data.error);
      event = added.data.board.events.find((row) => row.id === eventId);
    }
    assert.equal(event.draft.status, "scheduled");

    const danton = await call("/api/login", { method: "POST", body: { name: "Danton", pin: DEFAULT_PINS.Danton } });
    const blocked = await call(`/api/events/${eventId}/pick`, {
      method: "POST",
      cookie: danton.cookie,
      body: { boutId: event.bouts[0].id, side: "a" },
    });
    assert.equal(blocked.status, 400);
    assert.match(blocked.data.error, /not open yet/);
    const denied = await call(`/api/admin/events/${eventId}/reshuffle`, { method: "POST", cookie: danton.cookie });
    assert.equal(denied.status, 403);

    const shuffled = await call(`/api/admin/events/${eventId}/reshuffle`, { method: "POST", cookie: kyle.cookie });
    assert.equal(shuffled.status, 200, shuffled.data.error);
    event = shuffled.data.board.events.find((row) => row.id === eventId);
    assert.notEqual(event.draft.seed, firstSeed);
    assert.equal(event.draft.order.length, 6);
    assert.equal(new Set(event.draft.order).size, 6);
    assert.deepEqual(
      event.draft.order,
      seededShuffle(shuffled.data.board.players.map((player) => player.name), event.draft.seed),
    );
    assert.equal(event.draftAt, "2027-04-10T00:00:00.000Z");

    const moved = await call(`/api/admin/events/${eventId}`, {
      method: "PUT",
      cookie: kyle.cookie,
      body: { draftAt: "2020-01-01T00:00:00.000Z" },
    });
    assert.equal(moved.status, 200, moved.data.error);
    event = moved.data.board.events.find((row) => row.id === eventId);
    assert.equal(event.draft.status, "open");
    assert.equal(event.draft.onTheClock.playerName, event.draft.order[0]);

    const clock = await call("/api/login", {
      method: "POST",
      body: { name: event.draft.order[0], pin: DEFAULT_PINS[event.draft.order[0]] },
    });
    const otherName = event.draft.order[1];
    const other = await call("/api/login", {
      method: "POST",
      body: { name: otherName, pin: DEFAULT_PINS[otherName] },
    });
    const outOfTurn = await call(`/api/events/${eventId}/pick`, {
      method: "POST",
      cookie: other.cookie,
      body: { boutId: event.bouts[0].id, side: "a" },
    });
    assert.equal(outOfTurn.status, 403);
    const picked = await call(`/api/events/${eventId}/pick`, {
      method: "POST",
      cookie: clock.cookie,
      body: { boutId: event.bouts[0].id, side: "a" },
    });
    assert.equal(picked.status, 200, picked.data.error);
    const locked = await call(`/api/admin/events/${eventId}/reshuffle`, { method: "POST", cookie: kyle.cookie });
    assert.equal(locked.status, 400);
    assert.match(locked.data.error, /locked after the first pick/);
    const after = picked.data.board.events.find((row) => row.id === eventId);
    assert.equal(after.draft.seed, event.draft.seed);
    assert.equal(after.draft.slots[0].fighter, "Red 1");
    assert.equal(after.draft.slots[0].playerName, event.draft.order[0]);
  } finally {
    await stop();
  }
});

test("a JSON import keeps an explicit seed and order", async () => {
  const { call, stop } = await boot();
  try {
    const kyle = await call("/api/login", { method: "POST", body: { name: "Kyle", pin: DEFAULT_PINS.Kyle } });
    const seed = "octagon-test-seed";
    const order = seededShuffle(["Kyle", "Danton", "Joseph", "Austin", "Jacob", "Raymond"], seed);
    const imported = await call("/api/admin/import", {
      method: "POST",
      cookie: kyle.cookie,
      body: {
        number: 5,
        name: "UFC 341: Imported",
        date: "2027-06-12",
        draft: { seed, order },
        fights: [{ a: "Import A", b: "Import B", card: "Main card", weight_class: "Lightweight" }],
      },
    });
    assert.equal(imported.status, 200, imported.data.error);
    const event = imported.data.board.events.find((row) => row.leagueNumber === 5);
    assert.equal(event.draft.seed, seed);
    assert.deepEqual(event.draft.order, order);
    assert.equal(event.draftAt, "2027-06-12T00:00:00.000Z");
    assert.equal(event.draft.status, "scheduled");

    const mismatch = await call("/api/admin/import", {
      method: "POST",
      cookie: kyle.cookie,
      body: {
        number: 6,
        name: "UFC 342: Mismatch",
        date: "2027-06-19",
        draftSeed: seed,
        draftOrder: [...order].reverse(),
        fights: [{ a: "Nope A", b: "Nope B", card: "Main card", weight_class: "Lightweight" }],
      },
    });
    assert.equal(mismatch.status, 400);
    assert.match(mismatch.data.error, /does not match the seed/);
    const state = await call("/api/state", { cookie: kyle.cookie });
    assert.equal(state.data.board.events.some((row) => row.leagueNumber === 6), false);
    assert.equal(state.data.board.events[0].name, "UFC 336: Van vs. Kape");
    assert.deepEqual(
      state.data.board.events[0].draft.slots.filter((slot) => slot.playerName === "Kyle").map((slot) => slot.fighter),
      ["Joshua Van", "Vlasto Čepo", "José Montanha"],
    );
  } finally {
    await stop();
  }
});
