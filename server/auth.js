import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const COOKIE = "ol_session";
export const DEFAULT_PINS = {
  Kyle: "3360",
  Danton: "3361",
  Joseph: "3362",
  Austin: "3363",
  Jacob: "3364",
  Raymond: "3365",
};

const DUMMY = hashPin("0000");

export function hashPin(pin) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(String(pin), salt, 32).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPin(pin, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hash] = parts;
  const actual = scryptSync(String(pin), salt, 32);
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function checkPin(pin, stored) {
  if (!stored) {
    verifyPin(pin, DUMMY);
    return false;
  }
  return verifyPin(pin, stored);
}

export function signSession(playerId, secret, maxAgeMs) {
  const body = Buffer.from(
    JSON.stringify({ id: playerId, exp: Date.now() + maxAgeMs }),
  ).toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readSessionId(token, secret) {
  if (!token || !token.includes(".")) return null;
  const i = token.lastIndexOf(".");
  const body = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!payload?.id || !payload.exp || payload.exp < Date.now()) return null;
    return payload.id;
  } catch {
    return null;
  }
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (!key) continue;
    out[key] = decodeURIComponent(rest.join("="));
  }
  return out;
}

export function publicPlayer(row) {
  return {
    id: row.id,
    name: row.name,
    isAdmin: Boolean(row.is_admin),
  };
}
