export function draftSlots(eventNumber, players) {
  if (!Number.isInteger(eventNumber) || eventNumber < 1) {
    throw new Error("Event number must be a positive integer");
  }
  if (!players.length) throw new Error("The league has no managers");
  const start = (eventNumber - 1) % players.length;
  const forward = [...players.slice(start), ...players.slice(0, start)];
  const reverse = [...forward].reverse();
  return roundsToSlots([forward, reverse, forward]);
}

export function finalDraftSlots(seed, challenger) {
  return roundsToSlots([
    [seed, challenger],
    [challenger, seed],
    [seed, challenger],
  ]);
}

export function slotsForEvent(event, players, meta) {
  const ordered = [...players].sort((a, b) => a.sort_order - b.sort_order);
  if (event.is_championship) {
    if (!meta.finalist_1_id || !meta.finalist_2_id) {
      return {
        slots: [],
        blocked: "Lock the top two on the standings before this final draft.",
      };
    }
    const seed = ordered.find((p) => p.id === meta.finalist_1_id);
    const challenger = ordered.find((p) => p.id === meta.finalist_2_id);
    if (!seed || !challenger) {
      return { slots: [], blocked: "Finalists are missing from the league." };
    }
    return { slots: finalDraftSlots(seed, challenger), blocked: null };
  }
  return { slots: draftSlots(event.league_number, ordered), blocked: null };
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
