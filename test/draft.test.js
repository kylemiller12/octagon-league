import assert from "node:assert/strict";
import test from "node:test";
import { draftSlots, finalDraftSlots } from "../server/draft.js";

const managers = ["Kyle", "Danton", "Joseph", "Austin", "Jacob", "Raymond"].map((name, id) => ({
  id: id + 1,
  name,
  sort_order: id,
}));

function names(eventNumber) {
  return draftSlots(eventNumber, managers).map((slot) => slot.playerName);
}

test("event 1 snakes from Kyle and reverses round 2", () => {
  const slots = draftSlots(1, managers);
  assert.equal(slots.length, 18);
  assert.deepEqual(names(1).slice(0, 6), ["Kyle", "Danton", "Joseph", "Austin", "Jacob", "Raymond"]);
  assert.deepEqual(names(1).slice(6, 12), ["Raymond", "Jacob", "Austin", "Joseph", "Danton", "Kyle"]);
  assert.deepEqual(names(1).slice(12), ["Kyle", "Danton", "Joseph", "Austin", "Jacob", "Raymond"]);
  assert.deepEqual(
    slots.map((slot) => slot.round),
    [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3],
  );
});

test("the first pick rotates by event number", () => {
  assert.equal(names(2)[0], "Danton");
  assert.equal(names(3)[0], "Joseph");
  assert.equal(names(4)[0], "Austin");
  assert.equal(names(5)[0], "Jacob");
  assert.equal(names(6)[0], "Raymond");
  assert.equal(names(7)[0], "Kyle");
  assert.deepEqual(names(2).slice(6, 12), ["Kyle", "Raymond", "Jacob", "Austin", "Joseph", "Danton"]);
});

test("a final is a two-manager snake", () => {
  const slots = finalDraftSlots(managers[0], managers[1]);
  assert.deepEqual(
    slots.map((slot) => slot.playerName),
    ["Kyle", "Danton", "Danton", "Kyle", "Kyle", "Danton"],
  );
});
