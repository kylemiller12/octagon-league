export const DEFAULT_SETTINGS = {
  win: 10,
  koTko: 5,
  submission: 5,
  finishR1: 3,
  finishR2: 2,
  finishR3: 1,
  performanceBonus: 3,
  fightOfTheNight: 3,
  titleFightWin: 5,
  drawOrNc: 2,
  loss: 0,
  captainMultiplier: 2,
  interimTitleCounts: true,
  fotnCountsForLoser: true,
};

export const SETTINGS_FIELDS = [
  ["win", "Win", "number"],
  ["koTko", "KO/TKO", "number"],
  ["submission", "Submission", "number"],
  ["finishR1", "Finish in round 1", "number"],
  ["finishR2", "Finish in round 2", "number"],
  ["finishR3", "Finish in round 3", "number"],
  ["performanceBonus", "Performance bonus", "number"],
  ["fightOfTheNight", "Fight of the Night", "number"],
  ["titleFightWin", "Title-fight win", "number"],
  ["drawOrNc", "Draw or no contest", "number"],
  ["loss", "Loss", "number"],
  ["captainMultiplier", "Captain multiplier", "number"],
  ["interimTitleCounts", "Interim title counts", "boolean"],
  ["fotnCountsForLoser", "Fight of the Night counts for a loss", "boolean"],
];

export function scoreFighter({
  winner,
  side,
  method,
  finishRound,
  titleType,
  bonuses,
  isCaptain,
  settings,
}) {
  if (!winner) {
    return {
      pending: true,
      raw: 0,
      total: 0,
      multiplier: 1,
      lines: [],
      summary: "Awaiting result",
    };
  }

  const lines = [];
  const add = (label, points) => lines.push({ label, points });
  const won = winner === side;
  const draw = winner === "draw";
  const nc = winner === "nc";

  if (draw) add("Draw", settings.drawOrNc);
  else if (nc) add("No contest", settings.drawOrNc);
  else if (won) {
    add("Win", settings.win);
    if (method === "ko_tko") add("KO/TKO", settings.koTko);
    if (method === "submission") add("Submission", settings.submission);
    if (method === "ko_tko" || method === "submission") {
      const bonus = { 1: settings.finishR1, 2: settings.finishR2, 3: settings.finishR3 }[finishRound];
      if (bonus) add(`Finish R${finishRound}`, bonus);
    }
    const interim = titleType === "Interim championship";
    const belt = titleType === "Championship" || (interim && settings.interimTitleCounts);
    if (belt) add(interim ? "Interim title win" : "Title win", settings.titleFightWin);
  } else {
    add("Loss", settings.loss);
  }

  if (bonuses?.performance) add("Performance bonus", settings.performanceBonus);
  if (bonuses?.fotn && (won || draw || nc || settings.fotnCountsForLoser)) {
    add("Fight of the Night", settings.fightOfTheNight);
  }

  const raw = lines.reduce((sum, line) => sum + line.points, 0);
  const multiplier = isCaptain ? settings.captainMultiplier : 1;
  const total = raw * multiplier;
  return {
    pending: false,
    raw,
    total,
    multiplier,
    lines,
    summary: summaryFor({ won, draw, nc, method, finishRound }),
  };
}

function summaryFor({ won, draw, nc, method, finishRound }) {
  if (draw) return "Draw";
  if (nc) return "No contest";
  const how =
    method === "ko_tko"
      ? "KO/TKO"
      : method === "submission"
        ? "Submission"
        : "Decision";
  const round =
    (method === "ko_tko" || method === "submission") && finishRound ? ` R${finishRound}` : "";
  return won ? `Win · ${how}${round}` : `Loss · ${how}${round}`;
}

export function nightStatus(playerScores, bouts) {
  const decided = bouts.filter((bout) => bout.winner).length;
  const complete = bouts.length > 0 && decided === bouts.length && playerScores.length > 0;
  if (!playerScores.length || decided === 0) return { complete: false, leaders: [] };
  const top = Math.max(...playerScores.map((row) => row.points));
  return {
    complete,
    leaders: playerScores.filter((row) => row.points === top),
  };
}

export function rankStandings(rows) {
  const sorted = [...rows].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.eventsWon !== a.eventsWon) return b.eventsWon - a.eventsWon;
    return a.sortOrder - b.sortOrder;
  });
  let currentRank = 1;
  return sorted.map((row, index) => {
    const previous = sorted[index - 1];
    const tied =
      previous &&
      previous.points === row.points &&
      previous.eventsWon === row.eventsWon;
    if (!tied) currentRank = index + 1;
    return { ...row, rank: currentRank };
  });
}

export function normalizeSettings(input, base = DEFAULT_SETTINGS) {
  const next = { ...base };
  for (const [key, , kind] of SETTINGS_FIELDS) {
    if (input[key] === undefined) continue;
    if (kind === "boolean") {
      next[key] = Boolean(input[key]);
      continue;
    }
    const value = Number(input[key]);
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      throw new Error(`${key} must be a whole number from 0 to 100`);
    }
    if (key === "captainMultiplier" && (value < 1 || value > 10)) {
      throw new Error("Captain multiplier must be from 1 to 10");
    }
    next[key] = value;
  }
  return next;
}
