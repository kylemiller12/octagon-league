import { useLeague } from "./league.jsx";
import { formatDate, phaseLabel } from "./ui.jsx";

export function History({ go }) {
  const { board, setEventId } = useLeague();
  return (
    <div className="stack">
      <header className="page-intro">
        <p className="eyebrow">Season</p>
        <h1>Event history</h1>
      </header>
      {board.events.map((event) => (
        <article key={event.id} className="history-card">
          <button
            type="button"
            className="history-open"
            onClick={() => { setEventId(event.id); go("/scores"); }}
          >
            <span>
              <strong>{event.name}</strong>
              <small>{formatDate(event.eventDate)} · {phaseLabel(event)}</small>
            </span>
          </button>
          {event.night.complete ? (
            <p className="night-banner won">
              {event.night.leaders.map((leader) => `${leader.name} ${leader.points}`).join(" · ")}
            </p>
          ) : (
            <ul className="history-scores">
              {event.scores.map((score) => (
                <li key={score.playerId}><span>{score.name}</span><b>{score.points}</b></li>
              ))}
            </ul>
          )}
        </article>
      ))}
    </div>
  );
}
