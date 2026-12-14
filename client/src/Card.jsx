import { useLeague } from "./league.jsx";
import { EventSelect, Owner, groupBouts } from "./ui.jsx";

export function Card() {
  const { board, event, setEventId } = useLeague();
  if (!event) return <p className="quiet">No card yet.</p>;
  const groups = groupBouts(event.bouts);
  return (
    <div className="stack">
      <EventSelect events={board.events} event={event} setEventId={setEventId} />
      <header className="page-intro">
        <p className="eyebrow">Fight card</p>
        <h1>{event.name}</h1>
        <p className="meta">{event.bouts.length} fights · {event.draft.slots.filter((slot) => slot.fighter).length} drafted</p>
      </header>
      {groups.map(([segment, bouts]) => (
        <section key={segment}>
          <h2>{segment}</h2>
          {bouts.map((bout) => (
            <article key={bout.id} className="bout">
              <p className="bout-meta">
                <span>{bout.weightClass}</span>
                {bout.titleType ? <span className="belt">{bout.titleType === "Championship" ? "Title" : "Interim"}</span> : null}
                {bout.confirmed ? <span className="confirmed">Confirmed</span> : <span className="unconfirmed">Unconfirmed</span>}
              </p>
              <Fighter name={bout.fighterA} owner={bout.ownerA} won={bout.winner === "a"} lost={bout.winner === "b"} />
              <Fighter name={bout.fighterB} owner={bout.ownerB} won={bout.winner === "b"} lost={bout.winner === "a"} />
              {bout.resultLabel ? <p className="result-line">{bout.resultLabel}</p> : null}
              {bout.note ? <p className="note">{bout.note}</p> : null}
            </article>
          ))}
        </section>
      ))}
      {event.cardNotes ? (
        <details className="notes">
          <summary>Card notes</summary>
          <p>{event.cardNotes}</p>
        </details>
      ) : null}
    </div>
  );
}

function Fighter({ name, owner, won, lost }) {
  return (
    <div className={`fighter-line ${won ? "won" : ""} ${lost ? "lost" : ""}`}>
      <strong>{name}</strong>
      <Owner owner={owner} />
    </div>
  );
}
