import { useLeague } from "./league.jsx";
import { Countdown, FinalBanner, formatDate, formatWhen, phaseLabel } from "./ui.jsx";

export function Home({ go }) {
  const { me, board, event, setEventId, load } = useLeague();
  if (!event) return <p className="quiet">No card yet.</p>;
  const row = board.standings.find((item) => item.playerId === me.id);
  const roster = event.draft.slots.filter((slot) => slot.playerId === me.id && slot.fighter);
  const clock = board.events.find((item) => item.draft.onTheClock?.playerId === me.id);
  const needsCaptain = board.events.find((item) => {
    if (item.draft.status !== "complete" || item.captainsLocked) return false;
    const mine = item.scores.find((score) => score.playerId === me.id);
    return mine && !mine.fighters.some((fighter) => fighter.isCaptain);
  });

  return (
    <div className="stack">
      <p className="season-line">
        <span>{row?.points ?? 0} pts</span>
        <span>{row?.eventsWon ?? 0} nights</span>
        <span>#{row?.rank}</span>
      </p>
      {clock ? (
        <button className="alert-banner" onClick={() => { setEventId(clock.id); go("/draft"); }}>
          You're on the clock · {clock.name}
        </button>
      ) : null}
      {needsCaptain ? (
        <button className="alert-banner gold" onClick={() => { setEventId(needsCaptain.id); go("/draft"); }}>
          Name your captain
        </button>
      ) : null}
      <section className="hero">
        <p className="eyebrow">Next card</p>
        <h1>{event.name}</h1>
        <p className="meta">{formatDate(event.eventDate)}</p>
        {event.venue ? <p className="meta">{event.venue}</p> : null}
        {event.draft.status !== "complete" && event.draftAt ? (
          <>
            <p className="meta">Draft · {formatWhen(event.draftAt)}</p>
            <Countdown iso={event.draftAt} label="Countdown to the draft" done="Draft is open" onDone={() => load().catch(() => {})} />
            {event.startsAt ? <p className="meta">Main card · {formatWhen(event.startsAt)}</p> : null}
          </>
        ) : null}
        <Countdown iso={event.startsAt} />
        <ul className="times">
          {event.earlyPrelims ? <li><span>Early prelims</span><b>{event.earlyPrelims}</b></li> : null}
          {event.prelimsTime ? <li><span>Prelims</span><b>{event.prelimsTime}</b></li> : null}
          {event.mainCardTime ? <li><span>Main card</span><b>{event.mainCardTime}</b></li> : null}
        </ul>
        <p className="pill">{phaseLabel(event)}</p>
      </section>
      <section>
        <div className="section-head">
          <h2>Your team</h2>
          <button className="text-btn" onClick={() => go("/card")}>Full card</button>
        </div>
        {roster.length ? (
          <ul className="roster">
            {roster.map((slot) => (
              <li key={slot.pick} className={slot.isCaptain ? "captain" : ""}>
                <div>
                  <strong>{slot.fighter}</strong>
                  <span>vs {slot.opponent} · {slot.weightClass}</span>
                </div>
                {slot.isCaptain ? <em>C</em> : <small>R{slot.round}</small>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="quiet">No fighters yet. The draft board has the order.</p>
        )}
      </section>
      <FinalBanner final={board.final} />
    </div>
  );
}
