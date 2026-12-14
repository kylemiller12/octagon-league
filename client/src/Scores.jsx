import { useState } from "react";
import { useLeague } from "./league.jsx";
import { EventSelect } from "./ui.jsx";

export function Scores() {
  const { me, board, event, setEventId } = useLeague();
  const [openId, setOpenId] = useState(me.id);
  if (!event) return <p className="quiet">No card yet.</p>;
  const leaders = new Set(event.night.leaders.map((leader) => leader.playerId));
  return (
    <div className="stack">
      <EventSelect events={board.events} event={event} setEventId={setEventId} />
      <header className="page-intro">
        <p className="eyebrow">Scoreboard</p>
        <h1>{event.night.complete ? "Night decided" : event.night.leaders.length ? "Leading the night" : "Waiting on results"}</h1>
      </header>
      {event.night.leaders.length ? (
        <p className={`night-banner ${event.night.complete ? "won" : ""}`}>
          {event.night.leaders.map((leader) => leader.name).join(" · ")}
          {" · "}
          {event.night.leaders[0].points} pts
          {event.night.complete ? " · won the night" : ""}
        </p>
      ) : null}
      {event.scores.map((score) => (
        <article key={score.playerId} className={`score-card ${leaders.has(score.playerId) && event.night.leaders.length ? "leading" : ""}`}>
          <button type="button" className="score-head" onClick={() => setOpenId(openId === score.playerId ? null : score.playerId)}>
            <span>
              <strong>{score.name}</strong>
              {score.playerId === me.id ? <small>You</small> : null}
            </span>
            <b>{score.points}</b>
          </button>
          {openId === score.playerId ? (
            <ul className="breakdown">
              {score.fighters.map((fighter) => (
                <li key={`${fighter.boutId}-${fighter.side}`}>
                  <div className="fighter-total">
                    <strong>{fighter.isCaptain ? "C · " : ""}{fighter.fighter}</strong>
                    <span>{fighter.pending ? "—" : fighter.total}</span>
                  </div>
                  <p className="meta">vs {fighter.opponent} · {fighter.summary}</p>
                  {fighter.lines.length ? (
                    <ul>
                      {fighter.lines.map((line) => (
                        <li key={line.label}><span>{line.label}</span><span>{line.points > 0 ? `+${line.points}` : line.points}</span></li>
                      ))}
                      {fighter.multiplier > 1 ? <li><span>Captain x{fighter.multiplier}</span><span>{fighter.total}</span></li> : null}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </article>
      ))}
      {!event.scores.length ? <p className="quiet">Scores show up once the draft is filled.</p> : null}
    </div>
  );
}
