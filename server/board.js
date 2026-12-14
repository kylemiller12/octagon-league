import { slotsForEvent } from "./draft.js";
import { nightStatus, rankStandings, scoreFighter } from "./scoring.js";

export async function buildBoard(repo) {
  const players = await repo.getPlayers();
  const settings = await repo.getSettings();
  const meta = await repo.getMeta();
  const events = await repo.listEvents();
  const bouts = await repo.listBouts();
  const picks = await repo.listPicks();
  const names = new Map(players.map((player) => [player.id, player.name]));
  const builtEvents = events.map((event) =>
    buildEvent(event, players, meta, bouts, picks, settings, names),
  );

  const totals = new Map(
    players.map((player) => [
      player.id,
      {
        playerId: player.id,
        name: player.name,
        points: 0,
        eventsWon: 0,
        eventsPlayed: 0,
        sortOrder: player.sort_order,
      },
    ]),
  );
  for (const event of builtEvents) {
    for (const score of event.scores) {
      const row = totals.get(score.playerId);
      row.points += score.points;
      if (event.night.complete) {
        row.eventsPlayed += 1;
        if (event.night.leaders.some((leader) => leader.playerId === score.playerId)) {
          row.eventsWon += 1;
        }
      }
    }
  }

  const byId = new Map(players.map((player) => [player.id, player]));
  const finalists = [meta.finalist_1_id, meta.finalist_2_id]
    .map((id, index) => {
      const player = byId.get(id);
      return player ? { playerId: player.id, name: player.name, seed: index + 1 } : null;
    })
    .filter(Boolean);
  const champion = byId.get(meta.champion_id);

  return {
    app: "Octagon League",
    starterPinsRemain: players.some((player) => player.pin_is_default),
    settings,
    players: players.map((player) => ({
      id: player.id,
      name: player.name,
      isAdmin: Boolean(player.is_admin),
    })),
    standings: rankStandings([...totals.values()]),
    final: {
      status: meta.final_status,
      finalists,
      champion: champion ? { playerId: champion.id, name: champion.name } : null,
      eventId: meta.final_event_id,
    },
    events: builtEvents,
  };
}

function buildEvent(event, players, meta, allBouts, allPicks, settings, names) {
  const bouts = allBouts.filter((bout) => bout.event_id === event.id);
  const picks = allPicks.filter((pick) => pick.event_id === event.id);
  const plan = slotsForEvent(event, players, meta);
  const pickByNumber = new Map(picks.map((pick) => [pick.pick_number, pick]));
  const boutById = new Map(bouts.map((bout) => [bout.id, bout]));
  const slots = plan.slots.map((slot) => decorateSlot(slot, pickByNumber.get(slot.pick), boutById, names));
  const status = draftStatus(event, plan, slots, bouts.length);
  const onTheClock = status === "open" ? slots.find((slot) => !slot.fighter) || null : null;

  const ownerKey = new Map(picks.map((pick) => [`${pick.bout_id}:${pick.side}`, pick]));
  const publicBouts = bouts.map((bout) => ({
    id: bout.id,
    order: bout.bout_order,
    externalId: bout.external_id,
    segment: bout.segment,
    weightClass: bout.weight_class,
    titleType: bout.title_type,
    fighterA: bout.fighter_a,
    fighterB: bout.fighter_b,
    note: bout.note,
    confirmed: Boolean(bout.confirmed),
    winner: bout.winner,
    method: bout.method,
    finishRound: bout.finish_round,
    bonusA: { performance: Boolean(bout.bonus_a_performance), fotn: Boolean(bout.bonus_a_fotn) },
    bonusB: { performance: Boolean(bout.bonus_b_performance), fotn: Boolean(bout.bonus_b_fotn) },
    ownerA: owner(ownerKey.get(`${bout.id}:a`), names),
    ownerB: owner(ownerKey.get(`${bout.id}:b`), names),
    resultLabel: resultLabel(bout),
  }));

  const roster = new Map();
  for (const slot of slots) {
    if (!slot.fighter) continue;
    if (!roster.has(slot.playerId)) roster.set(slot.playerId, []);
    roster.get(slot.playerId).push(slot);
  }
  const scores = [...roster.entries()].map(([playerId, fighters]) => {
    const rows = fighters.map((slot) => {
      const bout = boutById.get(slot.boutId);
      const bonuses = slot.side === "a"
        ? { performance: Boolean(bout.bonus_a_performance), fotn: Boolean(bout.bonus_a_fotn) }
        : { performance: Boolean(bout.bonus_b_performance), fotn: Boolean(bout.bonus_b_fotn) };
      const scored = scoreFighter({
        winner: bout.winner,
        side: slot.side,
        method: bout.method,
        finishRound: bout.finish_round,
        titleType: bout.title_type,
        bonuses,
        isCaptain: slot.isCaptain,
        settings,
      });
      return {
        fighter: slot.fighter,
        opponent: slot.opponent,
        isCaptain: slot.isCaptain,
        boutId: slot.boutId,
        side: slot.side,
        weightClass: slot.weightClass,
        ...scored,
      };
    });
    return {
      playerId,
      name: names.get(playerId),
      points: rows.reduce((sum, row) => sum + row.total, 0),
      fighters: rows,
    };
  });
  scores.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  const night = nightStatus(scores, bouts);
  night.leaders = night.leaders.map((leader) => ({
    playerId: leader.playerId,
    name: leader.name,
    points: leader.points,
  }));

  return {
    id: event.id,
    leagueNumber: event.league_number,
    slug: event.slug,
    name: event.name,
    eventDate: event.event_date,
    venue: event.venue,
    earlyPrelims: event.early_prelims,
    prelimsTime: event.prelims_time,
    mainCardTime: event.main_card_time,
    startsAt: event.starts_at,
    phase: event.phase,
    cardNotes: event.card_notes,
    sources: event.sources ? event.sources.split("\n").filter(Boolean) : [],
    isChampionship: Boolean(event.is_championship),
    captainsLocked: Boolean(event.captains_locked),
    draftAt: event.draft_at || null,
    draft: {
      status,
      blocked: plan.blocked,
      seed: event.draft_seed || null,
      order: plan.slots.filter((slot) => slot.round === 1).map((slot) => slot.playerName),
      slots: slots.map(publicSlot),
      onTheClock: onTheClock ? publicSlot(onTheClock) : null,
    },
    bouts: publicBouts,
    scores,
    night,
  };
}

function draftStatus(event, plan, slots, boutCount) {
  const filled = slots.length > 0 && slots.every((slot) => slot.fighter);
  if (plan.blocked) return "blocked";
  if (filled) return "complete";
  if (slots.some((slot) => slot.fighter)) return "open";
  const at = event.draft_at ? Date.parse(event.draft_at) : NaN;
  if (Number.isFinite(at) && at > Date.now()) return "scheduled";
  const fighters = boutCount * 2;
  if (event.phase === "setup" && fighters < plan.slots.length) return "not_started";
  if (event.phase === "draft" || event.phase === "setup") return "open";
  return "not_started";
}

function decorateSlot(slot, pick, boutById, names) {
  if (!pick) {
    return {
      ...slot,
      pickId: null,
      boutId: null,
      side: null,
      fighter: null,
      opponent: null,
      isCaptain: false,
      weightClass: null,
      segment: null,
      titleType: null,
      confirmed: null,
    };
  }
  const bout = boutById.get(pick.bout_id);
  return {
    pick: slot.pick,
    round: pick.round,
    playerId: pick.player_id,
    playerName: names.get(pick.player_id),
    pickId: pick.id,
    boutId: bout.id,
    side: pick.side,
    fighter: pick.fighter_name,
    opponent: pick.side === "a" ? bout.fighter_b : bout.fighter_a,
    isCaptain: Boolean(pick.is_captain),
    weightClass: bout.weight_class,
    segment: bout.segment,
    titleType: bout.title_type,
    confirmed: Boolean(bout.confirmed),
  };
}

function publicSlot(slot) {
  return {
    pick: slot.pick,
    round: slot.round,
    playerId: slot.playerId,
    playerName: slot.playerName,
    pickId: slot.pickId,
    boutId: slot.boutId,
    side: slot.side,
    fighter: slot.fighter,
    opponent: slot.opponent,
    isCaptain: slot.isCaptain,
    weightClass: slot.weightClass,
    segment: slot.segment,
    titleType: slot.titleType,
    confirmed: slot.confirmed,
  };
}

function owner(pick, names) {
  if (!pick) return null;
  return {
    playerId: pick.player_id,
    name: names.get(pick.player_id),
    isCaptain: Boolean(pick.is_captain),
  };
}

function resultLabel(bout) {
  if (!bout.winner) return null;
  if (bout.winner === "draw") return "Draw";
  if (bout.winner === "nc") return "No contest";
  const winner = bout.winner === "a" ? bout.fighter_a : bout.fighter_b;
  const loser = bout.winner === "a" ? bout.fighter_b : bout.fighter_a;
  const method = bout.method === "ko_tko" ? "KO/TKO" : bout.method === "submission" ? "Submission" : "Decision";
  const round = (bout.method === "ko_tko" || bout.method === "submission") && bout.finish_round
    ? ` R${bout.finish_round}`
    : "";
  return `${winner} def. ${loser} · ${method}${round}`;
}
