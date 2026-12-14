import { hashPin, DEFAULT_PINS } from "./auth.js";
import { transaction } from "./db.js";
import { HttpError } from "./errors.js";
import { DEFAULT_SETTINGS } from "./scoring.js";
import { chicagoStart, slugify } from "./time.js";

export function settingsFromJson(scoring = {}) {
  const rounds = scoring.finish_round_bonus || {};
  return {
    ...DEFAULT_SETTINGS,
    win: num(scoring.win, DEFAULT_SETTINGS.win),
    koTko: num(scoring.ko_tko, DEFAULT_SETTINGS.koTko),
    submission: num(scoring.submission, DEFAULT_SETTINGS.submission),
    finishR1: num(rounds[1] ?? rounds["1"], DEFAULT_SETTINGS.finishR1),
    finishR2: num(rounds[2] ?? rounds["2"], DEFAULT_SETTINGS.finishR2),
    finishR3: num(rounds[3] ?? rounds["3"], DEFAULT_SETTINGS.finishR3),
    performanceBonus: num(scoring.performance_bonus, DEFAULT_SETTINGS.performanceBonus),
    fightOfTheNight: num(scoring.fight_of_the_night, DEFAULT_SETTINGS.fightOfTheNight),
    titleFightWin: num(scoring.title_fight_win, DEFAULT_SETTINGS.titleFightWin),
    drawOrNc: num(scoring.draw_or_nc, DEFAULT_SETTINGS.drawOrNc),
    loss: num(scoring.loss, DEFAULT_SETTINGS.loss),
    captainMultiplier: num(scoring.captain_multiplier, DEFAULT_SETTINGS.captainMultiplier),
    interimTitleCounts: scoring.interim_title_counts !== false,
    fotnCountsForLoser: scoring.fotn_counts_for_loser !== false,
  };
}

export async function seedIfEmpty(repo, json) {
  return transaction(repo.db, async () => {
    if ((await repo.playerCount()) > 0) return { seeded: false };
    for (const [index, name] of json.players.entries()) {
      const pin = DEFAULT_PINS[name] || String(1000 + index);
      await repo.insertPlayer({
        name,
        pin_hash: hashPin(pin),
        is_admin: name === "Kyle" ? 1 : 0,
        sort_order: index,
        pin_is_default: 1,
      });
    }
    await repo.saveSettings(settingsFromJson(json.scoring));
    await repo.ensureMeta();
    for (const event of json.events || []) await importEvent(repo, event);
    return { seeded: true };
  });
}

export async function importEvent(repo, raw) {
  const leagueNumber = Number(raw.number ?? raw.league_number ?? raw.leagueNumber);
  if (!Number.isInteger(leagueNumber) || leagueNumber < 1 || leagueNumber > 500) {
    throw new HttpError(400, "Each event needs a number.");
  }
  if (await repo.getEventByNumber(leagueNumber)) {
    return { skipped: true, reason: `Event ${leagueNumber} is already in the league.` };
  }
  const name = String(raw.name || "").trim();
  const eventDate = raw.date || raw.eventDate;
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate || "")) {
    throw new HttpError(400, "Each event needs a name and a YYYY-MM-DD date.");
  }
  const times = raw.start_times_ct || {};
  const main = raw.mainCardTime || times.main_card || null;
  const slugBase = raw.id && /^[a-z0-9-]+$/i.test(raw.id) ? String(raw.id).toLowerCase() : slugify(name);
  const slug = (await repo.getEventBySlug(slugBase)) ? `${slugBase}-${leagueNumber}` : slugBase;
  const championship = Boolean(raw.isChampionship || raw.is_championship);
  const eventId = await repo.insertEvent({
    league_number: leagueNumber,
    slug,
    name,
    event_date: eventDate,
    venue: raw.venue || null,
    early_prelims: raw.earlyPrelims || times.early_prelims || null,
    prelims_time: raw.prelimsTime || times.prelims || null,
    main_card_time: main,
    starts_at: raw.startsAt || chicagoStart(eventDate, main),
    phase: "setup",
    card_notes: raw.card_status || raw.cardNotes || raw.notes || null,
    sources: Array.isArray(raw.sources) ? raw.sources.join("\n") : raw.sources || null,
    is_championship: championship,
    captains_locked: 0,
  });

  const seen = new Set();
  const boutIds = new Map();
  for (const [index, fight] of (raw.fights || []).entries()) {
    const fighterA = String(fight.a || fight.fighterA || "").trim();
    const fighterB = String(fight.b || fight.fighterB || "").trim();
    if (!fighterA || !fighterB) throw new HttpError(400, `Fight ${index + 1} needs two fighters.`);
    for (const fighter of [fighterA, fighterB]) {
      const key = fighter.toLowerCase();
      if (seen.has(key)) throw new HttpError(400, `${fighter} is listed twice.`);
      seen.add(key);
    }
    const externalId = String(fight.id || `f${index + 1}`);
    const boutId = await repo.insertBout({
      event_id: eventId,
      bout_order: index + 1,
      external_id: externalId,
      segment: segmentName(fight.card || fight.segment),
      weight_class: String(fight.weight_class || fight.weightClass || "Catchweight").trim(),
      title_type: titleType(fight.title || fight.titleType),
      fighter_a: fighterA,
      fighter_b: fighterB,
      note: fight.note || null,
      confirmed: isConfirmed(fight) ? 1 : 0,
    });
    boutIds.set(externalId, boutId);
  }

  const byName = new Map((await repo.getPlayers()).map((player) => [player.name.toLowerCase(), player]));
  for (const slot of raw.draft?.slots || []) {
    const player = byName.get(String(slot.player || "").toLowerCase());
    if (!player) throw new HttpError(400, `Unknown manager ${slot.player}.`);
    const parsed = parseFighterId(slot.fighter_id);
    const bout = parsed ? await repo.getBout(boutIds.get(parsed.externalId)) : null;
    if (!bout) throw new HttpError(400, `Pick ${slot.pick} does not match a fight.`);
    const fighter = parsed.side === "a" ? bout.fighter_a : bout.fighter_b;
    if (fighter !== slot.fighter) {
      throw new HttpError(400, `Pick ${slot.pick} says ${slot.fighter} but that spot is ${fighter}.`);
    }
    await repo.insertPick({
      event_id: eventId,
      player_id: player.id,
      bout_id: bout.id,
      side: parsed.side,
      fighter_name: fighter,
      round: Number(slot.round),
      pick_number: Number(slot.pick),
      is_captain: 0,
    });
  }

  for (const [name, captain] of Object.entries(raw.draft?.captains || {})) {
    const player = byName.get(name.toLowerCase());
    if (!player || !captain?.fighter) continue;
    const pick = (await repo.picksForEvent(eventId))
      .find((row) => row.player_id === player.id && row.fighter_name === captain.fighter);
    if (!pick) throw new HttpError(400, `${name}'s captain ${captain.fighter} is not on their team.`);
    await repo.updatePick(pick.id, { is_captain: 1 });
  }

  const picks = await repo.picksForEvent(eventId);
  const needed = championship ? 6 : (await repo.getPlayers()).length * 3;
  if ((raw.draft?.slots || []).length >= needed && picks.length >= needed) {
    const ids = new Set(picks.map((pick) => pick.player_id));
    const ready = [...ids].every((id) => picks.some((pick) => pick.player_id === id && pick.is_captain));
    await repo.updateEvent(eventId, { phase: ready ? "ready" : "captains", captains_locked: ready ? 1 : 0 });
  } else if (picks.length) {
    await repo.updateEvent(eventId, { phase: "draft" });
  }
  return { skipped: false, eventId, name };
}

export function eventsFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.events)) return payload.events;
  if (payload && (payload.fights || payload.name)) return [payload];
  throw new HttpError(400, "JSON needs an event name and fights, or an events array.");
}

function num(value, fallback) {
  return Number.isInteger(value) ? value : fallback;
}

function segmentName(value) {
  const text = String(value || "").toLowerCase();
  if (text.includes("early")) return "Early prelims";
  if (text.includes("prelim")) return "Prelims";
  return "Main card";
}

function titleType(value) {
  if (!value) return null;
  const text = String(value).toLowerCase();
  if (text.includes("interim")) return "Interim championship";
  return "Championship";
}

function isConfirmed(fight) {
  if (fight.confirmed === false) return false;
  return !(fight.note && /not yet on ufc\.com/i.test(fight.note));
}

function parseFighterId(id) {
  const text = String(id || "");
  const side = text.slice(-1);
  if (side !== "a" && side !== "b") return null;
  return { externalId: text.slice(0, -1), side };
}
