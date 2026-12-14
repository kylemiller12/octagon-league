import { useEffect, useState } from "react";

export function Mark({ size = 36 }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <polygon points="18,3 46,3 61,18 61,46 46,61 18,61 3,46 3,18" fill="#140406" stroke="#ff2d2d" strokeWidth="4" />
      <text x="32" y="40" textAnchor="middle" fill="#f6f1e7" fontFamily="Oswald, sans-serif" fontSize="22" fontWeight="700">OL</text>
    </svg>
  );
}

export function Wordmark() {
  return (
    <div className="wordmark">
      <Mark />
      <div>
        <strong>Octagon</strong>
        <span>League</span>
      </div>
    </div>
  );
}

export function formatDate(iso) {
  if (!iso) return "";
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatWhen(iso) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));
}

export function chicagoLocalInput(iso) {
  if (!iso) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(iso)).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function phaseLabel(event) {
  if (!event) return "";
  if (event.draft?.status === "scheduled") return "Draft scheduled";
  if (event.draft.status === "complete" && event.phase === "ready") return "Draft complete";
  return {
    setup: "Building card",
    draft: "Draft live",
    captains: "Name captains",
    ready: "Draft complete",
    live: "Fight night",
    final: "Final",
  }[event.phase] || event.phase;
}

export function Countdown({ iso, label = "Countdown to the main card", done = "Fight night", onDone }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!iso || !onDone) return undefined;
    const delay = new Date(iso).getTime() - Date.now();
    if (delay <= 0) return undefined;
    const id = setTimeout(onDone, delay + 250);
    return () => clearTimeout(id);
  }, [iso, onDone]);
  if (!iso) return null;
  const diff = new Date(iso).getTime() - now;
  if (diff <= 0) return <p className="fight-night">{done}</p>;
  const total = Math.floor(diff / 1000);
  const parts = [
    ["Days", Math.floor(total / 86400)],
    ["Hrs", Math.floor((total % 86400) / 3600)],
    ["Min", Math.floor((total % 3600) / 60)],
    ["Sec", total % 60],
  ];
  return (
    <div className="countdown" aria-label={label}>
      {parts.map(([label, value]) => (
        <div key={label}>
          <strong>{String(value).padStart(2, "0")}</strong>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

export function groupBouts(bouts) {
  const order = ["Main card", "Prelims", "Early prelims"];
  const groups = new Map();
  for (const bout of bouts) {
    if (!groups.has(bout.segment)) groups.set(bout.segment, []);
    groups.get(bout.segment).push(bout);
  }
  return [...groups.entries()].sort((a, b) => {
    const ai = order.indexOf(a[0]);
    const bi = order.indexOf(b[0]);
    return (ai < 0 ? 9 : ai) - (bi < 0 ? 9 : bi);
  });
}

export function EventSelect({ events, event, setEventId }) {
  if (!events || events.length < 2 || !event) return null;
  return (
    <label className="event-select">
      <span>Card</span>
      <select value={event.id} onChange={(e) => setEventId(Number(e.target.value))}>
        {events.map((item) => (
          <option key={item.id} value={item.id}>{item.name}</option>
        ))}
      </select>
    </label>
  );
}

export function FinalBanner({ final }) {
  if (!final) return null;
  return (
    <section className="bracket">
      <p className="eyebrow">Season final</p>
      {final.finalists.length === 2 ? (
        <div className="versus">
          <div>
            <strong>{final.finalists[0].name}</strong>
            <span>1 seed</span>
          </div>
          <em>vs</em>
          <div>
            <strong>{final.finalists[1].name}</strong>
            <span>2 seed</span>
          </div>
        </div>
      ) : (
        <p className="quiet">The top two meet when the commissioner locks the table.</p>
      )}
      {final.champion ? <p className="champ">Champion · {final.champion.name}</p> : null}
    </section>
  );
}

export function Owner({ owner }) {
  if (!owner) return <span className="open-fighter">Open</span>;
  return (
    <span className={owner.isCaptain ? "owner captain" : "owner"}>
      {owner.name}
      {owner.isCaptain ? <i>C</i> : null}
    </span>
  );
}
