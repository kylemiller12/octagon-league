import { buildBoard } from "./board.js";
import { resolveDraftPlan, slotsForEvent } from "./draft.js";
import { HttpError } from "./errors.js";
import { hashPin } from "./auth.js";
import { transaction } from "./db.js";
import { eventsFromPayload, importEvent } from "./seed.js";
import { normalizeSettings } from "./scoring.js";
import { chicagoStart, parseDraftAt, requireDraftAt, slugify } from "./time.js";

export function createActions(repo) {
  async function mustEvent(id) {
    const event = await repo.getEvent(Number(id));
    if (!event) throw new HttpError(404, "Event not found.");
    return event;
  }

  async function plan(event) {
    return slotsForEvent(event, await repo.getPlayers(), await repo.getMeta());
  }

  async function refreshDraftPhase(eventId) {
    const event = await repo.getEvent(eventId);
    const { slots } = await plan(event);
    if (!slots.length) return;
    const picks = await repo.picksForEvent(eventId);
    const filled = slots.filter((slot) => picks.some((pick) => pick.pick_number === slot.pick));
    if (filled.length < slots.length) {
      if (event.phase !== "setup") {
        await repo.updateEvent(eventId, { phase: "draft", captains_locked: 0 });
      }
      return;
    }
    const ids = [...new Set(slots.map((slot) => slot.playerId))];
    const ready = ids.every((id) => picks.some((pick) => pick.player_id === id && pick.is_captain));
    if (event.phase === "live" || event.phase === "final") return;
    await repo.updateEvent(eventId, { phase: ready ? "ready" : "captains" });
  }

  async function assertCanPick(event) {
    if (event.phase !== "draft" && event.phase !== "setup") {
      throw new HttpError(400, "The draft is not open.");
    }
    const { slots, blocked } = await plan(event);
    if (blocked) throw new HttpError(400, blocked);
    const picks = await repo.picksForEvent(event.id);
    if (!picks.length && draftStillScheduled(event)) {
      throw new HttpError(400, "The draft is not open yet.");
    }
    if (event.phase === "setup") {
      const fighters = (await repo.listBouts()).filter((bout) => bout.event_id === event.id).length * 2;
      if (fighters < slots.length) {
        throw new HttpError(400, `Need ${slots.length} fighters. This card has ${fighters}.`);
      }
      await repo.updateEvent(event.id, { phase: "draft" });
    }
    return slots;
  }

  async function takenGuard(eventId, bout, side, exceptPickNumber) {
    const picks = await repo.picksForEvent(eventId);
    const clash = picks.find(
      (pick) => pick.bout_id === bout.id && pick.side === side && pick.pick_number !== exceptPickNumber,
    );
    if (clash) throw new HttpError(400, "That fighter is already taken.");
  }

  async function writeSlot(event, slot, bout, side) {
    if (bout.event_id !== event.id) throw new HttpError(400, "That fight is on another card.");
    await takenGuard(event.id, bout, side, slot.pick);
    const fighter = side === "a" ? bout.fighter_a : bout.fighter_b;
    const existing = (await repo.picksForEvent(event.id)).find((pick) => pick.pick_number === slot.pick);
    if (existing) {
      await repo.updatePick(existing.id, {
        player_id: slot.playerId,
        bout_id: bout.id,
        side,
        fighter_name: fighter,
        round: slot.round,
      });
    } else {
      await repo.insertPick({
        event_id: event.id,
        player_id: slot.playerId,
        bout_id: bout.id,
        side,
        fighter_name: fighter,
        round: slot.round,
        pick_number: slot.pick,
        is_captain: 0,
      });
    }
    await refreshDraftPhase(event.id);
  }

  return {
    createEvent(body) {
      return transaction(repo.db, async () => {
        const name = requiredText(body.name, "Event name", 120);
        const leagueNumber = positiveInt(body.leagueNumber, "Event number");
        const eventDate = requireDate(body.eventDate);
        if (await repo.getEventByNumber(leagueNumber)) {
          throw new HttpError(400, `Event ${leagueNumber} is already in the league.`);
        }
        const main = optionalText(body.mainCardTime, 40);
        const slugBase = slugify(name);
        const slug = await repo.getEventBySlug(slugBase) ? `${slugBase}-${leagueNumber}` : slugBase;
        const championship = Boolean(body.isChampionship);
        const suppliedOrder = body.draftOrder || body.draft_order;
        const suppliedSeed = body.draftSeed || body.draft_seed;
        if (suppliedOrder && !suppliedSeed) throw new HttpError(400, "A draft order needs its seed.");
        const plan = championship
          ? { draft_seed: null, draft_order: null }
          : resolveDraftPlan(await repo.getPlayers(), {
              seed: suppliedSeed,
              order: suppliedOrder,
            });
        const id = await repo.insertEvent({
          league_number: leagueNumber,
          slug,
          name,
          event_date: eventDate,
          venue: optionalText(body.venue, 160),
          early_prelims: optionalText(body.earlyPrelims, 40),
          prelims_time: optionalText(body.prelimsTime, 40),
          main_card_time: main,
          starts_at: body.startsAt || chicagoStart(eventDate, main),
          phase: "setup",
          card_notes: optionalText(body.cardNotes, 2000),
          sources: null,
          is_championship: championship ? 1 : 0,
          captains_locked: 0,
          draft_seed: plan.draft_seed,
          draft_order: plan.draft_order,
          draft_at: draftTime(body.draftAtLocal ?? body.draftAt ?? body.draft_at, eventDate),
        });
        return id;
      });
    },

    updateEvent(id, body) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(id);
        const picks = await repo.picksForEvent(event.id);
        const fields = {};
        if (body.name !== undefined) fields.name = requiredText(body.name, "Event name", 120);
        if (body.eventDate !== undefined) fields.event_date = requireDate(body.eventDate);
        if (body.venue !== undefined) fields.venue = optionalText(body.venue, 160);
        if (body.earlyPrelims !== undefined) fields.early_prelims = optionalText(body.earlyPrelims, 40);
        if (body.prelimsTime !== undefined) fields.prelims_time = optionalText(body.prelimsTime, 40);
        if (body.mainCardTime !== undefined) fields.main_card_time = optionalText(body.mainCardTime, 40);
        if (body.cardNotes !== undefined) fields.card_notes = optionalText(body.cardNotes, 2000);
        if (body.leagueNumber !== undefined) {
          if (picks.length) throw new HttpError(400, "Event number is locked after the first pick.");
          const leagueNumber = positiveInt(body.leagueNumber, "Event number");
          const existing = await repo.getEventByNumber(leagueNumber);
          if (existing && existing.id !== event.id) throw new HttpError(400, "That event number is taken.");
          fields.league_number = leagueNumber;
        }
        if (body.isChampionship !== undefined) {
          if (picks.length) throw new HttpError(400, "Final status is locked after the first pick.");
          fields.is_championship = body.isChampionship ? 1 : 0;
          if (!body.isChampionship && !event.draft_order) {
            const plan = resolveDraftPlan(await repo.getPlayers(), {});
            fields.draft_seed = plan.draft_seed;
            fields.draft_order = plan.draft_order;
          }
        }
        if (body.draftAt !== undefined || body.draftAtLocal !== undefined || body.draft_at !== undefined) {
          fields.draft_at = strictDraftTime(body.draftAtLocal ?? body.draftAt ?? body.draft_at);
        }
        const date = fields.event_date || event.event_date;
        const main = fields.main_card_time !== undefined ? fields.main_card_time : event.main_card_time;
        if (body.eventDate !== undefined || body.mainCardTime !== undefined) {
          fields.starts_at = chicagoStart(date, main);
        }
        await repo.updateEvent(event.id, fields);
      });
    },

    addBout(eventId, body) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        const fighterA = requiredText(body.fighterA, "Fighter A", 80);
        const fighterB = requiredText(body.fighterB, "Fighter B", 80);
        await assertUniqueFighters(repo, event.id, [fighterA, fighterB]);
        const order = (await repo.listBouts()).filter((bout) => bout.event_id === event.id).length + 1;
        return await repo.insertBout({
          event_id: event.id,
          bout_order: body.order ? positiveInt(body.order, "Order") : order,
          external_id: optionalText(body.externalId, 20) || `f${order}`,
          segment: segmentName(body.segment),
          weight_class: requiredText(body.weightClass, "Weight class", 60),
          title_type: titleType(body.titleType),
          fighter_a: fighterA,
          fighter_b: fighterB,
          note: optionalText(body.note, 300),
          confirmed: body.confirmed === false ? 0 : 1,
        });
      });
    },

    updateBout(boutId, body) {
      return transaction(repo.db, async () => {
        const bout = await repo.getBout(Number(boutId));
        if (!bout) throw new HttpError(404, "Fight not found.");
        const fighterA = body.fighterA !== undefined ? requiredText(body.fighterA, "Fighter A", 80) : bout.fighter_a;
        const fighterB = body.fighterB !== undefined ? requiredText(body.fighterB, "Fighter B", 80) : bout.fighter_b;
        if (fighterA.toLowerCase() === fighterB.toLowerCase()) {
          throw new HttpError(400, "A fight needs two different fighters.");
        }
        const others = repo
          .listBouts()
          .filter((row) => row.event_id === bout.event_id && row.id !== bout.id)
          .flatMap((row) => [row.fighter_a, row.fighter_b].map((name) => name.toLowerCase()));
        for (const fighter of [fighterA, fighterB]) {
          if (others.includes(fighter.toLowerCase())) throw new HttpError(400, `${fighter} is already on this card.`);
        }
        const fields = {
          fighter_a: fighterA,
          fighter_b: fighterB,
        };
        if (body.segment !== undefined) fields.segment = segmentName(body.segment);
        if (body.weightClass !== undefined) fields.weight_class = requiredText(body.weightClass, "Weight class", 60);
        if (body.titleType !== undefined) fields.title_type = titleType(body.titleType);
        if (body.note !== undefined) fields.note = optionalText(body.note, 300);
        if (body.confirmed !== undefined) fields.confirmed = body.confirmed ? 1 : 0;
        if (body.order !== undefined) fields.bout_order = positiveInt(body.order, "Order");
        await repo.updateBout(bout.id, fields);
        if (fighterA !== bout.fighter_a) await repo.renameFighter(bout.id, "a", fighterA);
        if (fighterB !== bout.fighter_b) await repo.renameFighter(bout.id, "b", fighterB);
      });
    },

    deleteBout(boutId) {
      return transaction(repo.db, async () => {
        const bout = await repo.getBout(Number(boutId));
        if (!bout) throw new HttpError(404, "Fight not found.");
        const picked = (await repo.picksForEvent(bout.event_id)).some((pick) => pick.bout_id === bout.id);
        if (picked) throw new HttpError(400, "Undraft both fighters before removing this fight.");
        await repo.deleteBout(bout.id);
      });
    },

    importPayload(payload) {
      return transaction(repo.db, async () => {
        const results = [];
        for (const event of eventsFromPayload(payload)) results.push(await importEvent(repo, event));
        return results;
      });
    },

    openDraft(eventId) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        if ((await repo.picksForEvent(event.id)).length) {
          throw new HttpError(400, "This draft already has picks.");
        }
        if (event.phase !== "setup" && event.phase !== "draft") {
          throw new HttpError(400, "This draft is already finished.");
        }
        const { slots, blocked } = await plan(event);
        if (blocked) throw new HttpError(400, blocked);
        const fighters = (await repo.listBouts()).filter((bout) => bout.event_id === event.id).length * 2;
        if (fighters < slots.length) {
          throw new HttpError(400, `Need ${slots.length} fighters. This card has ${fighters}.`);
        }
        await repo.updateEvent(event.id, { phase: "draft" });
      });
    },

    startDraftEarly(eventId) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        if ((await repo.picksForEvent(event.id)).length) {
          throw new HttpError(400, "This draft has already started.");
        }
        if (event.phase !== "setup" && event.phase !== "draft") {
          throw new HttpError(400, "This draft is already finished.");
        }
        const { slots, blocked } = await plan(event);
        if (blocked) throw new HttpError(400, blocked);
        const fighters = (await repo.listBouts()).filter((bout) => bout.event_id === event.id).length * 2;
        if (fighters < slots.length) {
          throw new HttpError(400, `Need ${slots.length} fighters. This card has ${fighters}.`);
        }
        await repo.updateEvent(event.id, {
          phase: "draft",
          draft_at: new Date(Date.now() - 1000).toISOString(),
        });
      });
    },

    reshuffle(eventId) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        if (event.is_championship) throw new HttpError(400, "The final order comes from the standings.");
        if ((await repo.picksForEvent(event.id)).length) {
          throw new HttpError(400, "Reshuffle is locked after the first pick.");
        }
        const plan = resolveDraftPlan(await repo.getPlayers(), {});
        await repo.updateEvent(event.id, {
          draft_seed: plan.draft_seed,
          draft_order: plan.draft_order,
        });
      });
    },

    resetDraft(eventId, confirm) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        if (confirm !== event.name) throw new HttpError(400, "Type the event name to reset the draft.");
        await repo.deletePicksForEvent(event.id);
        await repo.updateEvent(event.id, { phase: "setup", captains_locked: 0 });
      });
    },

    makePick(actor, eventId, body) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        const slots = await assertCanPick(event);
        const picks = await repo.picksForEvent(event.id);
        const slot = slots.find((item) => !picks.some((pick) => pick.pick_number === item.pick));
        if (!slot) throw new HttpError(400, "The draft is already full.");
        if (!actor.isAdmin && actor.id !== slot.playerId) throw new HttpError(403, "Not your turn.");
        const bout = await requireBout(repo, body.boutId);
        const side = requireSide(body.side);
        await writeSlot(event, slot, bout, side);
      });
    },

    setSlot(eventId, pickNumber, body) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        if (event.phase === "final") throw new HttpError(400, "Reopen the event before editing picks.");
        const picks = await repo.picksForEvent(event.id);
        if (!picks.length && draftStillScheduled(event)) {
          throw new HttpError(400, "The draft is not open yet.");
        }
        const { slots, blocked } = await plan(event);
        if (blocked) throw new HttpError(400, blocked);
        const slot = slots.find((item) => item.pick === Number(pickNumber));
        if (!slot) throw new HttpError(404, "That draft slot does not exist.");
        if (event.phase === "setup") await repo.updateEvent(event.id, { phase: "draft" });
        const bout = await requireBout(repo, body.boutId);
        await writeSlot(await repo.getEvent(event.id), slot, bout, requireSide(body.side));
      });
    },

    clearSlot(eventId, pickNumber) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        const pick = (await repo.picksForEvent(event.id)).find((row) => row.pick_number === Number(pickNumber));
        if (!pick) throw new HttpError(404, "That slot is empty.");
        await repo.deletePick(pick.id);
        await refreshDraftPhase(event.id);
      });
    },

    setCaptain(actor, eventId, body) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        const { slots } = await plan(event);
        const picks = await repo.picksForEvent(event.id);
        if (slots.length && picks.length < slots.length) {
          throw new HttpError(400, "Finish the draft before naming a captain.");
        }
        const playerId = actor.isAdmin && body.playerId ? Number(body.playerId) : actor.id;
        if (!actor.isAdmin && body.playerId && Number(body.playerId) !== actor.id) {
          throw new HttpError(403, "You can only name your own captain.");
        }
        if (event.captains_locked && !actor.isAdmin) {
          throw new HttpError(403, "Captains are locked.");
        }
        if (event.phase === "final" && !actor.isAdmin) {
          throw new HttpError(403, "This event is final.");
        }
        const pick = picks.find((row) => row.pick_number === Number(body.pickNumber) && row.player_id === playerId);
        if (!pick) throw new HttpError(400, "Choose a captain from your own three fighters.");
        for (const row of picks) {
          if (row.player_id === playerId) {
            await repo.updatePick(row.id, { is_captain: row.id === pick.id ? 1 : 0 });
          }
        }
        await refreshDraftPhase(event.id);
      });
    },

    lockCaptains(eventId) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        const { slots } = await plan(event);
        const picks = await repo.picksForEvent(event.id);
        const ids = [...new Set(slots.map((slot) => slot.playerId))];
        const missing = ids.filter((id) => !picks.some((pick) => pick.player_id === id && pick.is_captain));
        if (!slots.length || picks.length < slots.length || missing.length) {
          throw new HttpError(400, "Every manager still needs a captain.");
        }
        const phase = event.phase === "live" || event.phase === "final" ? event.phase : "ready";
        await repo.updateEvent(event.id, { captains_locked: 1, phase });
      });
    },

    saveResult(boutId, body) {
      return transaction(repo.db, async () => {
        const bout = await repo.getBout(Number(boutId));
        if (!bout) throw new HttpError(404, "Fight not found.");
        const event = await mustEvent(bout.event_id);
        const { slots } = await plan(event);
        const picks = await repo.picksForEvent(event.id);
        if (slots.length && picks.length < slots.length) {
          throw new HttpError(400, "Finish the draft before entering results.");
        }
        const ids = [...new Set(slots.map((slot) => slot.playerId))];
        if (ids.some((id) => !picks.some((pick) => pick.player_id === id && pick.is_captain))) {
          throw new HttpError(400, "Name every captain before results go in.");
        }
        const winner = body.winner;
        if (!["a", "b", "draw", "nc"].includes(winner)) {
          throw new HttpError(400, "Pick a winner, a draw, or a no contest.");
        }
        let method = body.method || null;
        let finishRound = body.finishRound ? Number(body.finishRound) : null;
        if (winner === "draw" || winner === "nc") {
          method = winner === "draw" ? "draw" : "nc";
          finishRound = null;
        } else if (!["ko_tko", "submission", "decision"].includes(method)) {
          throw new HttpError(400, "Pick a method.");
        } else if (method === "ko_tko" || method === "submission") {
          if (![1, 2, 3, 4, 5].includes(finishRound)) {
            throw new HttpError(400, "A finish needs the round, from 1 to 5.");
          }
        } else {
          finishRound = [1, 2, 3, 4, 5].includes(finishRound) ? finishRound : null;
        }
        await repo.updateBout(bout.id, {
          winner,
          method,
          finish_round: finishRound,
          bonus_a_performance: body.bonusAPerformance ? 1 : 0,
          bonus_a_fotn: body.bonusAFotn ? 1 : 0,
          bonus_b_performance: body.bonusBPerformance ? 1 : 0,
          bonus_b_fotn: body.bonusBFotn ? 1 : 0,
        });
        if (event.phase === "ready" || event.phase === "captains") {
          await repo.updateEvent(event.id, { phase: "live", captains_locked: 1 });
        }
      });
    },

    clearResult(boutId) {
      return transaction(repo.db, async () => {
        const bout = await repo.getBout(Number(boutId));
        if (!bout) throw new HttpError(404, "Fight not found.");
        await repo.updateBout(bout.id, {
          winner: null,
          method: null,
          finish_round: null,
          bonus_a_performance: 0,
          bonus_a_fotn: 0,
          bonus_b_performance: 0,
          bonus_b_fotn: 0,
        });
        const event = await repo.getEvent(bout.event_id);
        const remaining = (await repo.listBouts()).filter((row) => row.event_id === event.id && row.id !== bout.id && row.winner);
        if (!remaining.length && event.phase === "live") {
          await repo.updateEvent(event.id, { phase: "ready" });
        }
      });
    },

    finalizeEvent(eventId) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        const bouts = (await repo.listBouts()).filter((bout) => bout.event_id === event.id);
        if (!bouts.length || bouts.some((bout) => !bout.winner)) {
          throw new HttpError(400, "Enter every result before closing the night.");
        }
        await repo.updateEvent(event.id, { phase: "final", captains_locked: 1 });
      });
    },

    reopenEvent(eventId) {
      return transaction(repo.db, async () => {
        const event = await mustEvent(eventId);
        if (event.phase !== "final") throw new HttpError(400, "This night is still open.");
        await repo.updateEvent(event.id, { phase: "live" });
      });
    },

    saveSettings(body) {
      return transaction(repo.db, async () => {
        try {
          await repo.saveSettings(normalizeSettings(body, await repo.getSettings()));
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(400, error.message);
        }
      });
    },

    setPin(body) {
      return transaction(repo.db, async () => {
        const player = await repo.getPlayer(Number(body.playerId));
        if (!player) throw new HttpError(404, "Manager not found.");
        const pin = String(body.pin || "");
        if (!/^\d{4,8}$/.test(pin)) throw new HttpError(400, "PIN must be 4 to 8 digits.");
        await repo.updatePin(player.id, hashPin(pin));
      });
    },

    lockFinalists() {
      return transaction(repo.db, async () => {
        const board = await buildBoard(repo);
        const [first, second] = board.standings;
        if (!second) throw new HttpError(400, "Need two managers on the standings.");
        const championship = (await repo.listEvents()).find((event) => event.is_championship);
        await repo.updateMeta({
          final_status: "set",
          finalist_1_id: first.playerId,
          finalist_2_id: second.playerId,
          champion_id: null,
          final_event_id: championship ? championship.id : null,
        });
      });
    },

    clearFinalists() {
      return transaction(repo.db, async () => {
        const championship = (await repo.listEvents()).find((event) => event.is_championship);
        if (championship && (await repo.picksForEvent(championship.id)).length) {
          throw new HttpError(400, "Reset the final draft before clearing finalists.");
        }
        await repo.updateMeta({
          final_status: "not_set",
          finalist_1_id: null,
          finalist_2_id: null,
          champion_id: null,
          final_event_id: null,
        });
      });
    },

    setChampion(body) {
      return transaction(repo.db, async () => {
        const meta = await repo.getMeta();
        const playerId = Number(body.playerId);
        if (playerId !== meta.finalist_1_id && playerId !== meta.finalist_2_id) {
          throw new HttpError(400, "The champion has to be one of the finalists.");
        }
        await repo.updateMeta({ champion_id: playerId, final_status: "complete" });
      });
    },

    async clearChampion() {
      await repo.updateMeta({ champion_id: null, final_status: "set" });
    },
  };
}

function requiredText(value, label, max) {
  const text = String(value || "").trim();
  if (!text) throw new HttpError(400, `${label} is required.`);
  if (text.length > max) throw new HttpError(400, `${label} is too long.`);
  return text;
}

function optionalText(value, max) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  return requiredText(value, "Value", max);
}

function positiveInt(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 500) {
    throw new HttpError(400, `${label} must be a positive integer.`);
  }
  return number;
}

function draftStillScheduled(event) {
  if (!event.draft_at) return false;
  const at = Date.parse(event.draft_at);
  return Number.isFinite(at) && at > Date.now();
}

function draftTime(value, eventDate) {
  try {
    return parseDraftAt(value, eventDate);
  } catch (error) {
    throw new HttpError(400, error.message);
  }
}

function strictDraftTime(value) {
  try {
    return requireDraftAt(value);
  } catch (error) {
    throw new HttpError(400, error.message);
  }
}

function requireDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) {
    throw new HttpError(400, "Use a YYYY-MM-DD date.");
  }
  return value;
}

function requireSide(side) {
  if (side !== "a" && side !== "b") throw new HttpError(400, "Pick a fighter on this card.");
  return side;
}

async function requireBout(repo, id) {
  const bout = await repo.getBout(Number(id));
  if (!bout) throw new HttpError(404, "Fight not found.");
  return bout;
}

async function assertUniqueFighters(repo, eventId, names) {
  if (names[0].toLowerCase() === names[1].toLowerCase()) {
    throw new HttpError(400, "A fight needs two different fighters.");
  }
  const existing = (await repo.listBouts())
    .filter((bout) => bout.event_id === eventId)
    .flatMap((bout) => [bout.fighter_a, bout.fighter_b].map((name) => name.toLowerCase()));
  for (const name of names) {
    if (existing.includes(name.toLowerCase())) throw new HttpError(400, `${name} is already on this card.`);
  }
}

function segmentName(value) {
  const text = String(value || "").toLowerCase();
  if (text.includes("early")) return "Early prelims";
  if (text.includes("prelim")) return "Prelims";
  if (text.includes("main")) return "Main card";
  if (["Main card", "Prelims", "Early prelims"].includes(value)) return value;
  return "Main card";
}

function titleType(value) {
  if (!value || value === "none") return null;
  const text = String(value).toLowerCase();
  if (text.includes("interim")) return "Interim championship";
  if (text.includes("champion") || text === "title") return "Championship";
  return null;
}
