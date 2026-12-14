export function defaultDraftAt(eventDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(eventDate || ""))) return null;
  const [year, month, day] = eventDate.split("-").map(Number);
  const previous = new Date(Date.UTC(year, month - 1, day));
  previous.setUTCDate(previous.getUTCDate() - 1);
  const date = previous.toISOString().slice(0, 10);
  return chicagoStart(date, "7:00 PM");
}

export function parseDraftAt(value, eventDate) {
  if (value == null || String(value).trim() === "") return defaultDraftAt(eventDate);
  const parsed = interpretDraftAt(value);
  if (!parsed) throw new Error("Draft time is not a valid date.");
  return parsed;
}

export function requireDraftAt(value) {
  if (value == null || String(value).trim() === "") throw new Error("Draft time is required.");
  const parsed = interpretDraftAt(value);
  if (!parsed) throw new Error("Draft time is not a valid date.");
  return parsed;
}

// A value with no timezone is a Chicago wall time. An ISO instant is kept.
export function interpretDraftAt(value) {
  const text = String(value).trim();
  const local = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (local) return wallTimeToUtc(local[1], Number(local[2]), Number(local[3]), "America/Chicago");
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function chicagoStart(date, timeLabel) {
  if (!date || !timeLabel) return null;
  const match = String(timeLabel).match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const ap = match[3].toUpperCase();
  if (ap === "PM" && hour !== 12) hour += 12;
  if (ap === "AM" && hour === 12) hour = 0;
  return wallTimeToUtc(date, hour, minute, "America/Chicago");
}

export function wallTimeToUtc(date, hour, minute, timeZone) {
  const utc = new Date(
    Date.UTC(
      Number(date.slice(0, 4)),
      Number(date.slice(5, 7)) - 1,
      Number(date.slice(8, 10)),
      hour,
      minute,
      0,
    ),
  );
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(fmt.formatToParts(utc).map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return new Date(utc.getTime() - (asUtc - utc.getTime())).toISOString();
}

export function slugify(value) {
  const slug = String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "event";
}
