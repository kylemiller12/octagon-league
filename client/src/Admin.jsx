import { useEffect, useState } from "react";
import { useLeague } from "./league.jsx";
import { chicagoLocalInput, EventSelect, phaseLabel } from "./ui.jsx";

const FIELDS = [
  ["win", "Win"],
  ["koTko", "KO/TKO"],
  ["submission", "Submission"],
  ["finishR1", "Finish in round 1"],
  ["finishR2", "Finish in round 2"],
  ["finishR3", "Finish in round 3"],
  ["performanceBonus", "Performance bonus"],
  ["fightOfTheNight", "Fight of the Night"],
  ["titleFightWin", "Title-fight win"],
  ["drawOrNc", "Draw or no contest"],
  ["loss", "Loss"],
  ["captainMultiplier", "Captain multiplier"],
];

export function Admin() {
  const { me, board, event, setEventId, act, run, setToast } = useLeague();
  const [settings, setSettings] = useState(null);
  const [pinPlayer, setPinPlayer] = useState(board.players[0]?.id || "");
  const [pin, setPin] = useState("");
  const [draft, setDraft] = useState(blankEvent(board));
  const [bout, setBout] = useState(blankBout());
  const [raw, setRaw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [draftLocal, setDraftLocal] = useState("");

  useEffect(() => {
    setDraftLocal(chicagoLocalInput(event?.draftAt));
  }, [event?.id, event?.draftAt]);

  useEffect(() => {
    if (!settings && board.settings) setSettings(board.settings);
  }, [board.settings, settings]);

  if (!me.isAdmin) return <p className="quiet">Commissioner only.</p>;

  return (
    <div className="stack admin">
      <header className="page-intro">
        <p className="eyebrow">Commissioner</p>
        <h1>Admin</h1>
        {board.starterPinsRemain ? <p className="form-error">Starter PINs are still active. Change them before you share the link.</p> : null}
      </header>

      <section>
        <h2>Scoring</h2>
        {settings ? (
          <form onSubmit={(e) => {
            e.preventDefault();
            const body = { ...settings };
            for (const [key] of FIELDS) body[key] = Number(settings[key]);
            run(() => act("/api/admin/settings", { method: "PUT", body }));
          }}>
            <div className="settings-grid">
              {FIELDS.map(([key, label]) => (
                <label key={key}>
                  <span>{label}</span>
                  <input inputMode="numeric" value={settings[key]} onChange={(e) => setSettings({ ...settings, [key]: e.target.value })} />
                </label>
              ))}
            </div>
            <label className="check"><input type="checkbox" checked={Boolean(settings.interimTitleCounts)} onChange={(e) => setSettings({ ...settings, interimTitleCounts: e.target.checked })} /> Interim title counts</label>
            <label className="check"><input type="checkbox" checked={Boolean(settings.fotnCountsForLoser)} onChange={(e) => setSettings({ ...settings, fotnCountsForLoser: e.target.checked })} /> Fight of the Night counts on a loss</label>
            <button className="primary" type="submit">Save scoring</button>
          </form>
        ) : null}
      </section>

      <section>
        <h2>PINs</h2>
        <form onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await act("/api/admin/pins", { method: "PUT", body: { playerId: Number(pinPlayer), pin } });
            setPin("");
            setToast({ kind: "ok", text: "PIN updated." });
          });
        }}>
          <label>
            <span>Manager</span>
            <select value={pinPlayer} onChange={(e) => setPinPlayer(e.target.value)}>
              {board.players.map((player) => <option key={player.id} value={player.id}>{player.name}{player.isAdmin ? " · commissioner" : ""}</option>)}
            </select>
          </label>
          <label>
            <span>New PIN</span>
            <input inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} placeholder="4 to 8 digits" />
          </label>
          <button className="primary" type="submit">Set PIN</button>
        </form>
      </section>

      <section>
        <h2>New card</h2>
        <form onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const data = await act("/api/admin/events", { body: { ...draft, leagueNumber: Number(draft.leagueNumber), isChampionship: Boolean(draft.isChampionship) } });
            if (data?.id) setEventId(data.id);
            setDraft(blankEvent(data?.board || board));
            setToast({ kind: "ok", text: "Card added." });
          });
        }}>
          <label><span>Name</span><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="UFC 337: Main Event" /></label>
          <label><span>Event number</span><input inputMode="numeric" value={draft.leagueNumber} onChange={(e) => setDraft({ ...draft, leagueNumber: e.target.value })} /></label>
          <label><span>Date</span><input type="date" value={draft.eventDate} onChange={(e) => setDraft({ ...draft, eventDate: e.target.value })} /></label>
          <label><span>Venue</span><input value={draft.venue} onChange={(e) => setDraft({ ...draft, venue: e.target.value })} /></label>
          <label><span>Early prelims</span><input value={draft.earlyPrelims} onChange={(e) => setDraft({ ...draft, earlyPrelims: e.target.value })} placeholder="3:00 PM CT" /></label>
          <label><span>Prelims</span><input value={draft.prelimsTime} onChange={(e) => setDraft({ ...draft, prelimsTime: e.target.value })} placeholder="5:00 PM CT" /></label>
          <label><span>Main card</span><input value={draft.mainCardTime} onChange={(e) => setDraft({ ...draft, mainCardTime: e.target.value })} placeholder="7:00 PM CT" /></label>
          <label className="check"><input type="checkbox" checked={Boolean(draft.isChampionship)} onChange={(e) => setDraft({ ...draft, isChampionship: e.target.checked })} /> Championship final for the top two</label>
          <button className="primary" type="submit">Create card</button>
        </form>
        <form className="import-form" onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const data = await act("/api/admin/import", { body: { raw } });
            const notes = (data?.results || []).map((row) => row.skipped ? row.reason : `Added ${row.name}`).join(" ");
            setToast({ kind: "ok", text: notes || "Imported." });
            setRaw("");
          });
        }}>
          <label>
            <span>Import JSON</span>
            <textarea value={raw} onChange={(e) => setRaw(e.target.value)} rows={5} placeholder='{"number":2,"name":"UFC 337","date":"2027-03-06","fights":[{"a":"Fighter A","b":"Fighter B","card":"Main card","weight_class":"Lightweight"}]}' />
          </label>
          <button className="primary" type="submit">Import</button>
        </form>
      </section>

      {event ? (
        <section>
          <h2>This card</h2>
          <EventSelect events={board.events} event={event} setEventId={setEventId} />
          <p className="meta">{phaseLabel(event)} · event {event.leagueNumber}</p>
          {event.draft.order?.length ? <p className="order-line">Order: {event.draft.order.join(", ")}</p> : null}
          {event.draft.seed ? <p className="seed-line">Seed {event.draft.seed}</p> : null}
          {event.draft.status === "complete" ? null : (
            <form onSubmit={(e) => {
              e.preventDefault();
              run(() => act(`/api/admin/events/${event.id}`, { method: "PUT", body: { draftAtLocal: draftLocal } }));
            }}>
              <label>
                <span>Draft time (Chicago)</span>
                <input type="datetime-local" value={draftLocal} onChange={(e) => setDraftLocal(e.target.value)} />
              </label>
              <button type="submit">Save draft time</button>
            </form>
          )}
          <div className="admin-actions">
            {event.draft.status === "scheduled" ? <button type="button" className="primary" onClick={() => run(() => act(`/api/admin/events/${event.id}/start-draft`))}>Start draft early</button> : null}
            {event.phase === "setup" && event.draft.status === "not_started" ? <button type="button" className="primary" onClick={() => run(() => act(`/api/admin/events/${event.id}/open-draft`))}>Open draft</button> : null}
            {!event.isChampionship && !event.draft.slots.some((slot) => slot.fighter) ? (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm("Draw a new draft order? This replaces the seed.")) {
                    run(() => act(`/api/admin/events/${event.id}/reshuffle`));
                  }
                }}
              >
                Reshuffle order
              </button>
            ) : null}
            {event.draft.status === "complete" && !event.captainsLocked ? <button type="button" onClick={() => run(() => act(`/api/admin/events/${event.id}/lock-captains`))}>Lock captains</button> : null}
            {event.night.complete && event.phase !== "final" ? <button type="button" className="primary" onClick={() => run(() => act(`/api/admin/events/${event.id}/finalize`))}>Close the night</button> : null}
            {event.phase === "final" ? <button type="button" onClick={() => run(() => act(`/api/admin/events/${event.id}/reopen`))}>Reopen night</button> : null}
          </div>
          <form className="reset-form" onSubmit={(e) => {
            e.preventDefault();
            run(() => act(`/api/admin/events/${event.id}/reset-draft`, { body: { confirm } }));
          }}>
            <label>
              <span>Reset draft</span>
              <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={event.name} />
            </label>
            <button className="danger-btn" type="submit">Reset</button>
          </form>

          <h2>Add a fight</h2>
          <form onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await act(`/api/admin/events/${event.id}/bouts`, { body: bout });
              setBout(blankBout());
            });
          }}>
            <label><span>Fighter A</span><input value={bout.fighterA} onChange={(e) => setBout({ ...bout, fighterA: e.target.value })} /></label>
            <label><span>Fighter B</span><input value={bout.fighterB} onChange={(e) => setBout({ ...bout, fighterB: e.target.value })} /></label>
            <label><span>Weight class</span><input value={bout.weightClass} onChange={(e) => setBout({ ...bout, weightClass: e.target.value })} /></label>
            <label>
              <span>Segment</span>
              <select value={bout.segment} onChange={(e) => setBout({ ...bout, segment: e.target.value })}>
                <option>Main card</option>
                <option>Prelims</option>
                <option>Early prelims</option>
              </select>
            </label>
            <label>
              <span>Title</span>
              <select value={bout.titleType} onChange={(e) => setBout({ ...bout, titleType: e.target.value })}>
                <option value="none">None</option>
                <option value="Championship">Championship</option>
                <option value="Interim championship">Interim</option>
              </select>
            </label>
            <label className="check"><input type="checkbox" checked={bout.confirmed !== false} onChange={(e) => setBout({ ...bout, confirmed: e.target.checked })} /> Confirmed</label>
            <button className="primary" type="submit">Add fight</button>
          </form>

          <h2>Results</h2>
          {event.bouts.map((fight) => <ResultForm key={fight.id} bout={fight} run={run} act={act} />)}
        </section>
      ) : null}

      <section>
        <h2>Final</h2>
        <p className="meta">Locks the current top two. Points lead, then nights won.</p>
        <div className="admin-actions">
          <button type="button" className="primary" onClick={() => run(() => act("/api/admin/finalists"))}>Lock finalists</button>
          <button type="button" onClick={() => run(() => act("/api/admin/finalists", { method: "DELETE" }))}>Clear finalists</button>
        </div>
        {board.final.finalists.length === 2 ? (
          <div className="admin-actions">
            {board.final.finalists.map((finalist) => (
              <button key={finalist.playerId} type="button" onClick={() => run(() => act("/api/admin/champion", { method: "PUT", body: { playerId: finalist.playerId } }))}>
                Crown {finalist.name}
              </button>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function ResultForm({ bout, run, act }) {
  const [winner, setWinner] = useState(bout.winner || "a");
  const [method, setMethod] = useState(bout.method && !["draw", "nc"].includes(bout.method) ? bout.method : "decision");
  const [finishRound, setFinishRound] = useState(bout.finishRound || 1);
  const [bonusAPerformance, setBonusAPerformance] = useState(bout.bonusA.performance);
  const [bonusAFotn, setBonusAFotn] = useState(bout.bonusA.fotn);
  const [bonusBPerformance, setBonusBPerformance] = useState(bout.bonusB.performance);
  const [bonusBFotn, setBonusBFotn] = useState(bout.bonusB.fotn);
  const quiet = winner === "draw" || winner === "nc";
  return (
    <details className="result-form">
      <summary>{bout.fighterA} vs {bout.fighterB}{bout.resultLabel ? ` · ${bout.resultLabel}` : ""}</summary>
      <form onSubmit={(e) => {
        e.preventDefault();
        run(() => act(`/api/admin/bouts/${bout.id}/result`, {
          method: "PUT",
          body: { winner, method: quiet ? null : method, finishRound: quiet ? null : Number(finishRound), bonusAPerformance, bonusAFotn, bonusBPerformance, bonusBFotn },
        }));
      }}>
        <label>
          <span>Winner</span>
          <select value={winner} onChange={(e) => setWinner(e.target.value)}>
            <option value="a">{bout.fighterA}</option>
            <option value="b">{bout.fighterB}</option>
            <option value="draw">Draw</option>
            <option value="nc">No contest</option>
          </select>
        </label>
        {quiet ? null : (
          <>
            <label>
              <span>Method</span>
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="ko_tko">KO/TKO</option>
                <option value="submission">Submission</option>
                <option value="decision">Decision</option>
              </select>
            </label>
            {method === "decision" ? null : (
              <label>
                <span>Round</span>
                <select value={finishRound} onChange={(e) => setFinishRound(e.target.value)}>
                  {[1, 2, 3, 4, 5].map((round) => <option key={round} value={round}>{round}</option>)}
                </select>
              </label>
            )}
          </>
        )}
        <label className="check"><input type="checkbox" checked={bonusAPerformance} onChange={(e) => setBonusAPerformance(e.target.checked)} /> {bout.fighterA} performance</label>
        <label className="check"><input type="checkbox" checked={bonusAFotn} onChange={(e) => setBonusAFotn(e.target.checked)} /> {bout.fighterA} Fight of the Night</label>
        <label className="check"><input type="checkbox" checked={bonusBPerformance} onChange={(e) => setBonusBPerformance(e.target.checked)} /> {bout.fighterB} performance</label>
        <label className="check"><input type="checkbox" checked={bonusBFotn} onChange={(e) => setBonusBFotn(e.target.checked)} /> {bout.fighterB} Fight of the Night</label>
        <div className="admin-actions">
          <button className="primary" type="submit">Save result</button>
          <button type="button" onClick={() => run(() => act(`/api/admin/bouts/${bout.id}/result`, { method: "DELETE" }))}>Clear</button>
        </div>
      </form>
    </details>
  );
}

function blankEvent(board) {
  const next = (board?.events?.reduce((max, event) => Math.max(max, event.leagueNumber), 0) || 0) + 1;
  return {
    name: "",
    leagueNumber: next,
    eventDate: "",
    venue: "",
    earlyPrelims: "3:00 PM CT",
    prelimsTime: "5:00 PM CT",
    mainCardTime: "7:00 PM CT",
    isChampionship: false,
  };
}

function blankBout() {
  return { fighterA: "", fighterB: "", weightClass: "Welterweight", segment: "Main card", titleType: "none", confirmed: true };
}
