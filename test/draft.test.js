import assert from "node:assert/strict";
import test from "node:test";
import { draftSlots, finalDraftSlots, seededShuffle, slotsForEvent, snakeSlots } from "../server/draft.js";
import { defaultDraftAt } from "../server/time.js";

const managers = ["Kyle", "Danton", "Joseph", "Austin", "Jacob", "Raymond"].map((name, id) => ({
  id: id + 1,
  name,
  sort_order: id,
}));

function names(eventNumber) {
  return draftSlots(eventNumber, managers).map((slot) => slot.playerName);
}

test("a stored order is a three-round snake", () => {
  const roundOne = [managers[3], managers[0], managers[5], managers[1], managers[4], managers[2]];
  const slots = snakeSlots(roundOne);
  const order = slots.map((slot) => slot.playerName);
  assert.equal(slots.length, 18);
  assert.deepEqual(order.slice(0, 6), ["Austin", "Kyle", "Raymond", "Danton", "Jacob", "Joseph"]);
  assert.deepEqual(order.slice(6, 12), ["Joseph", "Jacob", "Danton", "Raymond", "Kyle", "Austin"]);
  assert.deepEqual(order.slice(12), order.slice(0, 6));
  assert.deepEqual(
    slots.map((slot) => slot.round),
    [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3],
  );
});

test("cards with no stored order keep the UFC 336 rotation", () => {
  assert.deepEqual(names(1).slice(0, 6), ["Kyle", "Danton", "Joseph", "Austin", "Jacob", "Raymond"]);
  assert.deepEqual(names(1).slice(6, 12), ["Raymond", "Jacob", "Austin", "Joseph", "Danton", "Kyle"]);
  assert.equal(names(2)[0], "Danton");
  assert.equal(names(7)[0], "Kyle");
  const event = { league_number: 1, is_championship: 0, draft_order: null };
  const { slots } = slotsForEvent(event, managers, {});
  assert.deepEqual(slots.slice(0, 6).map((slot) => slot.playerName), names(1).slice(0, 6));
});

test("a stored order replaces the rotation", () => {
  const ids = [4, 1, 6, 2, 5, 3];
  const event = { league_number: 4, is_championship: 0, draft_order: JSON.stringify(ids) };
  const { slots } = slotsForEvent(event, managers, {});
  assert.deepEqual(slots.slice(0, 6).map((slot) => slot.playerId), ids);
  assert.deepEqual(
    slots.slice(6, 12).map((slot) => slot.playerId),
    [...ids].reverse(),
  );
});

test("the same seed always shuffles the six managers once", () => {
  const seed = "octagon-test-seed";
  const once = seededShuffle(managers, seed).map((player) => player.name);
  const twice = seededShuffle(managers.map((player) => player.name), seed);
  assert.deepEqual(once, twice);
  assert.deepEqual(once, ["Austin", "Jacob", "Joseph", "Kyle", "Danton", "Raymond"]);
  assert.equal(new Set(once).size, 6);
  assert.deepEqual([...once].sort(), managers.map((player) => player.name).sort());
  assert.notDeepEqual(seededShuffle(managers, "other-seed").map((player) => player.name), once);
});

test("a final is a two-manager snake and ignores a stored order", () => {
  const slots = finalDraftSlots(managers[0], managers[1]);
  assert.deepEqual(
    slots.map((slot) => slot.playerName),
    ["Kyle", "Danton", "Danton", "Kyle", "Kyle", "Danton"],
  );
  const event = {
    is_championship: 1,
    league_number: 9,
    draft_order: JSON.stringify([6, 5, 4, 3, 2, 1]),
  };
  const planned = slotsForEvent(event, managers, { finalist_1_id: 1, finalist_2_id: 2 });
  assert.deepEqual(planned.slots.map((slot) => slot.playerName), slots.map((slot) => slot.playerName));
});

test("the default draft time is 7:00 PM Chicago the day before", () => {
  assert.equal(defaultDraftAt("2027-03-06"), "2027-03-06T01:00:00.000Z");
  assert.equal(defaultDraftAt("2027-03-01"), "2027-03-01T01:00:00.000Z");
  assert.equal(defaultDraftAt("2027-07-18"), "2027-07-18T00:00:00.000Z");
});
