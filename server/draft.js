import { createHash, randomBytes } from "node:crypto";
import { HttpError } from "./errors.js";

// Domain string mixed into every shuffle hash. Bump it only when the
// shuffle itself changes, which would make old seeds mean a new order.
export const SHUFFLE_DOMAIN = "octagon-league-draft-v1";

export function randomDraftSeed() {
  return randomBytes(16).toString("hex");
}

// Fisher-Yates over SHA-256(domain + newline + seed + newline + counter).
// Counter starts at 0 and increases by one for every hash, including
// rejected draws. The index is rejection-sampled so it is uniform.
export function seededShuffle(items, seed) {
  const text = String(seed ?? "").trim();
  if (!text) throw new Error("Draft seed is required.");
  const list = [...items];
  let counter = 0;
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = uniformBelow(text, () => counter++, i + 1);
    const swap = list[i];
    list[i] = list[j];
    list[j] = swap;
  }
  return list;
}

function uniformBelow(seed, nextCounter, limit) {
  if (limit <= 1) return 0;
  const span = Math.floor(0x100000000 / limit) * limit;
  for (;;) {
    const hash = createHash("sha256")
      .update(`${SHUFFLE_DOMAIN}\n${seed}\n${nextCounter()}`)
      .digest();
    const value = hash.readUInt32BE(0);
    if (value < span) return value % limit;
  }
}

export function sortManagers(players) {
  return [...players].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
}

export function resolveDraftPlan(players, { seed, order } = {}) {
  const sorted = sortManagers(players);
  if (!sorted.length) throw new HttpError(400, "The league has no managers.");
  const cleanSeed = seed == null || String(seed).trim() === "" ? null : String(seed).trim();
  if (Array.isArray(order) && order.length) {
    const roundOne = playersInOrder(sorted, order);
    if (cleanSeed) {
      const expected = seededShuffle(sorted, cleanSeed).map((player) => player.id);
      if (expected.some((id, index) => id !== roundOne[index].id)) {
        throw new HttpError(400, "That draft order does not match the seed.");
      }
    }
    return {
      draft_seed: cleanSeed,
      draft_order: JSON.stringify(roundOne.map((player) => player.id)),
    };
  }
  const useSeed = cleanSeed || randomDraftSeed();
  const shuffled = seededShuffle(sorted, useSeed);
  return {
    draft_seed: useSeed,
    draft_order: JSON.stringify(shuffled.map((player) => player.id)),
  };
}

function playersInOrder(sorted, order) {
  const byName = new Map(sorted.map((player) => [player.name.toLowerCase(), player]));
  const byId = new Map(sorted.map((player) => [player.id, player]));
  const roundOne = [];
  const seen = new Set();
  for (const raw of order) {
    const token = String(raw ?? "").trim();
    const player = /^\d+$/.test(token) ? byId.get(Number(token)) : byName.get(token.toLowerCase());
    if (!player) throw new HttpError(400, `Unknown manager ${raw}.`);
    if (seen.has(player.id)) throw new HttpError(400, `${player.name} is listed twice in the draft order.`);
    seen.add(player.id);
    roundOne.push(player);
  }
  if (roundOne.length !== sorted.length) {
    throw new HttpError(400, "Draft order must list every manager once.");
  }
  return roundOne;
}

export function snakeSlots(roundOne) {
  const reverse = [...roundOne].reverse();
  return roundsToSlots([roundOne, reverse, roundOne]);
}

// Events with no stored order, including UFC 336, keep the old rotation:
// card N starts at seat (N − 1) mod 6 in the base order.
export function draftSlots(eventNumber, players) {
  if (!Number.isInteger(eventNumber) || eventNumber < 1) {
    throw new Error("Event number must be a positive integer");
  }
  if (!players.length) throw new Error("The league has no managers");
  const start = (eventNumber - 1) % players.length;
  const forward = [...players.slice(start), ...players.slice(0, start)];
  return snakeSlots(forward);
}

export function finalDraftSlots(seed, challenger) {
  return roundsToSlots([
    [seed, challenger],
    [challenger, seed],
    [seed, challenger],
  ]);
}

export function slotsForEvent(event, players, meta) {
  const ordered = sortManagers(players);
  if (event.is_championship) {
    if (!meta.finalist_1_id || !meta.finalist_2_id) {
      return {
        slots: [],
        blocked: "Lock the top two on the standings before this final draft.",
      };
    }
    const seed = ordered.find((player) => player.id === meta.finalist_1_id);
    const challenger = ordered.find((player) => player.id === meta.finalist_2_id);
    if (!seed || !challenger) {
      return { slots: [], blocked: "Finalists are missing from the league." };
    }
    return { slots: finalDraftSlots(seed, challenger), blocked: null };
  }
  const stored = playersFromStoredOrder(event.draft_order, ordered);
  if (stored) return { slots: snakeSlots(stored), blocked: null };
  return { slots: draftSlots(event.league_number, ordered), blocked: null };
}

export function playersFromStoredOrder(raw, ordered) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed) || parsed.length !== ordered.length) return null;
  const byId = new Map(ordered.map((player) => [player.id, player]));
  const byName = new Map(ordered.map((player) => [player.name.toLowerCase(), player]));
  const roundOne = parsed.map((value) => {
    const token = String(value ?? "").trim();
    if (/^\d+$/.test(token)) return byId.get(Number(token)) || null;
    return byName.get(token.toLowerCase()) || null;
  });
  if (roundOne.some((player) => !player)) return null;
  if (new Set(roundOne.map((player) => player.id)).size !== ordered.length) return null;
  return roundOne;
}

function roundsToSlots(rounds) {
  const slots = [];
  rounds.forEach((roundPlayers, roundIndex) => {
    for (const player of roundPlayers) {
      slots.push({
        pick: slots.length + 1,
        round: roundIndex + 1,
        playerId: player.id,
        playerName: player.name,
      });
    }
  });
  return slots;
}
