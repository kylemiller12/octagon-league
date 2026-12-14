import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, nightStatus, rankStandings, scoreFighter } from "../server/scoring.js";

function score(overrides) {
  return scoreFighter({
    winner: "a",
    side: "a",
    method: "decision",
    finishRound: null,
    titleType: null,
    bonuses: {},
    isCaptain: false,
    settings: DEFAULT_SETTINGS,
    ...overrides,
  });
}

test("decision, finish, title, and captain scoring", () => {
  assert.equal(score({}).total, 10);
  assert.equal(score({ method: "ko_tko", finishRound: 1 }).total, 18);
  assert.equal(score({ method: "submission", finishRound: 2 }).total, 17);
  assert.equal(score({ method: "ko_tko", finishRound: 3, titleType: "Championship" }).total, 21);
  assert.equal(score({ titleType: "Interim championship" }).total, 15);
  assert.equal(score({ method: "ko_tko", finishRound: 5 }).total, 15);
  assert.equal(score({ method: "decision", finishRound: 3 }).total, 10);
  assert.equal(
    score({ method: "ko_tko", finishRound: 1, isCaptain: true }).total,
    36,
  );
});

test("losses, draws, no contests, and bonuses", () => {
  assert.equal(score({ winner: "b" }).total, 0);
  assert.equal(score({ winner: "b", bonuses: { fotn: true } }).total, 3);
  assert.equal(score({ winner: "b", bonuses: { fotn: true }, settings: { ...DEFAULT_SETTINGS, fotnCountsForLoser: false } }).total, 0);
  assert.equal(score({ bonuses: { performance: true, fotn: true } }).total, 16);
  assert.equal(score({ winner: "draw" }).total, 2);
  assert.equal(score({ winner: "nc" }).total, 2);
  assert.equal(score({ winner: null }).pending, true);
  const both = ["a", "b"].map((side) => score({ side, bonuses: { fotn: true }, winner: "a" }).total);
  assert.deepEqual(both, [13, 3]);
});

test("standings use nights won to break a points tie", () => {
  const ranked = rankStandings([
    { name: "Kyle", points: 30, eventsWon: 1, sortOrder: 0 },
    { name: "Danton", points: 30, eventsWon: 2, sortOrder: 1 },
    { name: "Joseph", points: 40, eventsWon: 0, sortOrder: 2 },
    { name: "Austin", points: 30, eventsWon: 2, sortOrder: 3 },
  ]);
  assert.deepEqual(
    ranked.map((row) => [row.name, row.rank]),
    [
      ["Joseph", 1],
      ["Danton", 2],
      ["Austin", 2],
      ["Kyle", 4],
    ],
  );
});

test("a night is undecided until a result exists", () => {
  const quiet = nightStatus([{ playerId: 1, points: 0 }], [{ winner: null }]);
  assert.equal(quiet.complete, false);
  assert.equal(quiet.leaders.length, 0);
  const done = nightStatus(
    [
      { playerId: 1, name: "Kyle", points: 10 },
      { playerId: 2, name: "Danton", points: 10 },
    ],
    [{ winner: "a" }],
  );
  assert.equal(done.complete, true);
  assert.equal(done.leaders.length, 2);
});
