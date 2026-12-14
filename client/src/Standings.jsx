import { useLeague } from "./league.jsx";
import { FinalBanner } from "./ui.jsx";

export function Standings({ go }) {
  const { board } = useLeague();
  return (
    <div className="stack">
      <header className="page-intro">
        <p className="eyebrow">Season</p>
        <h1>Standings</h1>
        <p className="meta">Points first. Nights won break a tie.</p>
      </header>
      <FinalBanner final={board.final} />
      <ol className="table">
        {board.standings.map((row) => (
          <li key={row.playerId}>
            <b>{row.rank}</b>
            <div>
              <strong>{row.name}</strong>
              <span>{row.eventsWon} nights · {row.eventsPlayed} played</span>
            </div>
            <em>{row.points}</em>
          </li>
        ))}
      </ol>
      <button className="text-btn history-link" onClick={() => go("/history")}>Event history</button>
      <p className="rules">
        Snake draft, three rounds, one fighter a round. Each card gets a new random order, proved by the seed on the draft board. Round 2 reverses.
        The captain's points count double. High score wins the night. Numbered events only. Fight Night cards are out.
      </p>
    </div>
  );
}
