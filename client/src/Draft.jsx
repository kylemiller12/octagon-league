import { useMemo, useState } from "react";
import { useLeague } from "./league.jsx";
import { Countdown, EventSelect, formatWhen, groupBouts, phaseLabel } from "./ui.jsx";

export function Draft() {
  const { me, board, event, setEventId, act, run, load } = useLeague();
  const [query, setQuery] = useState("");
  const [replacing, setReplacing] = useState(null);
  const [forPlayer, setForPlayer] = useState(me.id);
  const groups = useMemo(() => groupBouts(event?.bouts || []), [event]);
  if (!event) return <p className="quiet">No card yet.</p>;

  const clock = event.draft.onTheClock;
  const canPick = event.draft.status === "open" && clock && (me.isAdmin || me.id === clock.playerId);
  const showPicker = canPick || replacing;
  const needle = query.trim().toLowerCase();
  const rounds = [1, 2, 3].map((round) => event.draft.slots.filter((slot) => slot.round === round));
  const roster = event.draft.slots.filter((slot) => slot.playerId === Number(forPlayer) && slot.fighter);
  const canName = event.draft.status === "complete" && roster.length && (!event.captainsLocked || me.isAdmin);

  async function choose(boutId, side) {
    await run(async () => {
      if (replacing) {
        await act(`/api/admin/events/${event.id}/slots/${replacing}`, { method: "PUT", body: { boutId, side } });
        setReplacing(null);
      } else {
        await act(`/api/events/${event.id}/pick`, { body: { boutId, side } });
      }
      setQuery("");
    });
  }

  return (
    <div className="stack">
      <EventSelect events={board.events} event={event} setEventId={setEventId} />
      <section className="draft-status">
        <p className="eyebrow">Draft board</p>
        <h1>{event.draft.status === "complete" ? "Draft complete" : clock ? `${clock.playerName} is on the clock` : phaseLabel(event)}</h1>
        {event.draft.blocked ? <p className="form-error">{event.draft.blocked}</p> : null}
        {event.draftAt ? <p className="meta">Draft · {formatWhen(event.draftAt)}</p> : null}
        {event.draft.status !== "complete" && event.draftAt ? (
          <Countdown iso={event.draftAt} label="Countdown to the draft" done="Draft is open" onDone={() => load().catch(() => {})} />
        ) : null}
        {event.draft.order?.length ? <p className="order-line">Order: {event.draft.order.join(", ")}</p> : null}
        {event.draft.seed ? <p className="seed-line">Seed {event.draft.seed}</p> : null}
        {canPick ? <p className="meta">{me.isAdmin && me.id !== clock.playerId ? `Picking for ${clock.playerName}.` : "Your pick. One fighter, and nobody else can take them."}</p> : null}
        {event.draft.status === "scheduled" ? <p className="quiet">Picks open at the draft time. The commissioner can start it early.</p> : null}
        {event.draft.status === "not_started" ? <p className="quiet">The order is set. The card needs the rest of its fights before picks open.</p> : null}
      </section>

      {showPicker ? (
        <section className="picker">
          <label className="search">
            <span className="sr">Find a fighter</span>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a fighter" />
          </label>
          {groups.map(([segment, bouts]) => (
            <div key={segment}>
              <h2>{segment}</h2>
              {bouts.map((bout) => (
                <div key={bout.id} className="pick-bout">
                  <p>{bout.weightClass}{bout.titleType ? ` · ${bout.titleType === "Championship" ? "Title" : "Interim"}` : ""}{bout.confirmed ? "" : " · Unconfirmed"}</p>
                  {["A", "B"].map((side) => {
                    const key = side === "A" ? "fighterA" : "fighterB";
                    const owner = side === "A" ? bout.ownerA : bout.ownerB;
                    const name = bout[key];
                    if (needle && !name.toLowerCase().includes(needle)) return null;
                    const mine = replacing && owner && event.draft.slots.find((slot) => slot.pick === replacing && slot.boutId === bout.id && slot.side === side.toLowerCase());
                    return (
                      <button
                        key={side}
                        type="button"
                        disabled={Boolean(owner) && !mine}
                        onClick={() => choose(bout.id, side.toLowerCase())}
                      >
                        <strong>{name}</strong>
                        <span>{owner ? (mine ? "This slot" : `Taken · ${owner.name}`) : "Available"}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
          {replacing ? <button className="text-btn" onClick={() => setReplacing(null)}>Cancel change</button> : null}
        </section>
      ) : null}

      {canName ? (
        <section className="captain-box">
          <h2>Captain</h2>
          <p className="meta">Their points count double.</p>
          {me.isAdmin ? (
            <label className="event-select">
              <span>Manager</span>
              <select value={forPlayer} onChange={(e) => setForPlayer(Number(e.target.value))}>
                {board.players.map((player) => <option key={player.id} value={player.id}>{player.name}</option>)}
              </select>
            </label>
          ) : null}
          <div className="captain-row">
            {roster.map((slot) => (
              <button
                key={slot.pick}
                type="button"
                className={slot.isCaptain ? "on" : ""}
                onClick={() => run(() => act(`/api/events/${event.id}/captain`, {
                  body: { pickNumber: slot.pick, playerId: Number(forPlayer) },
                }))}
              >
                {slot.isCaptain ? "C · " : ""}{slot.fighter}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {rounds.map((slots, index) => (
        <section key={index}>
          <h2>Round {index + 1}</h2>
          <ol className="slots">
            {slots.map((slot) => (
              <li key={slot.pick} className={`${slot.fighter ? "" : "empty"} ${clock?.pick === slot.pick ? "clock" : ""} ${slot.isCaptain ? "captain" : ""}`}>
                <b>{String(slot.pick).padStart(2, "0")}</b>
                <div>
                  <span>{slot.playerName}</span>
                  <strong>{slot.fighter || (clock?.pick === slot.pick ? "On the clock" : "Waiting")}</strong>
                  {slot.opponent ? <small>vs {slot.opponent}</small> : null}
                </div>
                {slot.isCaptain ? <em>C</em> : null}
              </li>
            ))}
          </ol>
        </section>
      ))}
      {me.isAdmin && event.phase !== "final" && event.draft.slots.some((slot) => slot.fighter) ? (
        <details className="notes">
          <summary>Edit picks</summary>
          <div className="captain-row">
            {event.draft.slots.filter((slot) => slot.fighter).map((slot) => (
              <button key={slot.pick} type="button" onClick={() => setReplacing(slot.pick)}>
                {slot.pick}. {slot.playerName} · {slot.fighter}
              </button>
            ))}
            <button
              type="button"
              className="danger-btn"
              onClick={() => {
                const last = [...event.draft.slots].reverse().find((slot) => slot.fighter);
                if (last && window.confirm(`Remove pick ${last.pick}, ${last.fighter}?`)) {
                  run(() => act(`/api/admin/events/${event.id}/slots/${last.pick}`, { method: "DELETE" }));
                }
              }}
            >
              Undo last pick
            </button>
          </div>
        </details>
      ) : null}
    </div>
  );
}
