import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import express from "express";
import { WebSocketServer } from "ws";
import { fileURLToPath } from "node:url";
import { createActions } from "./actions.js";
import { checkPin, COOKIE, parseCookies, publicPlayer, readSessionId, signSession } from "./auth.js";
import { buildBoard } from "./board.js";
import { createRepo, openDatabase } from "./db.js";
import { ensureDraftPlans } from "./draftPlan.js";
import { HttpError } from "./errors.js";
import { seedIfEmpty } from "./seed.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAX_AGE = 1000 * 60 * 60 * 24 * 30;

export function databaseTarget({ dbPath } = {}) {
  if (dbPath) return { file: dbPath };
  const url = process.env.TURSO_DATABASE_URL?.trim();
  if (url) return { url, authToken: process.env.TURSO_AUTH_TOKEN?.trim() || "" };
  return { file: path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "octagon.sqlite") };
}

export function createApp({ dbPath, seedPath, sessionSecret } = {}) {
  const secret = sessionSecret || process.env.SESSION_SECRET || "octagon-league-dev-secret";
  const seedFile = seedPath || path.join(ROOT, "data", "league.json");
  const leagueJson = JSON.parse(fs.readFileSync(seedFile, "utf8"));
  const clients = new Set();
  let repo;
  let actions;
  const ready = (async () => {
    const client = await openDatabase(databaseTarget({ dbPath }));
    repo = createRepo(client);
    actions = createActions(repo);
    await seedIfEmpty(repo, leagueJson);
    await ensureDraftPlans(repo);
    return client;
  })();

  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "2mb" }));

  async function currentUser(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    const id = readSessionId(token, secret);
    if (!id) return null;
    const row = await repo.getPlayer(id);
    return row ? publicPlayer(row) : null;
  }

  async function requireUser(req) {
    const me = await currentUser(req);
    if (!me) throw new HttpError(401, "Log in first.");
    return me;
  }

  async function requireAdmin(req) {
    const me = await requireUser(req);
    if (!me.isAdmin) throw new HttpError(403, "Commissioner only.");
    return me;
  }

  async function prepareBoard() {
    await ensureDraftPlans(repo);
    return buildBoard(repo);
  }

  async function publish() {
    const board = await prepareBoard();
    const payload = JSON.stringify({ type: "state", board });
    for (const socket of clients) {
      if (socket.readyState === 1) socket.send(payload);
    }
    return board;
  }

  function fail(res, error) {
    if (res.headersSent) return;
    const status = error instanceof HttpError ? error.status : error instanceof SyntaxError ? 400 : 500;
    if (status === 500) console.error(error);
    const waking = error?.code === "BOOT";
    res.status(waking ? 503 : status).json({
      error: waking ? "Octagon League is still waking up." : status === 500 ? "Something went wrong." : error.message,
    });
  }

  function route(fn) {
    return (req, res) => {
      ready
        .then(() => fn(req, res))
        .catch((error) => fail(res, error));
    };
  }

  function cookie(req, token, maxAge) {
    const secure = req.secure ? "; Secure" : "";
    return `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure}`;
  }

  const hits = new Map();
  function rateLimit(req) {
    const ip = req.ip || "local";
    const now = Date.now();
    const row = hits.get(ip) || { count: 0, reset: now + 60_000 };
    if (now > row.reset) {
      row.count = 0;
      row.reset = now + 60_000;
    }
    row.count += 1;
    hits.set(ip, row);
    if (row.count > 40) throw new HttpError(429, "Too many sign-in tries. Wait a minute.");
  }

  const storage = databaseTarget({ dbPath }).url ? "turso" : "file";
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, name: "Octagon League", storage });
  });

  app.get("/api/options", route(async (_req, res) => {
    res.json({
      app: "Octagon League",
      players: (await repo.getPlayers()).map((player) => player.name),
    });
  }));

  app.post("/api/login", route(async (req, res) => {
    rateLimit(req);
    const name = String(req.body?.name || "").trim();
    const pin = String(req.body?.pin || "");
    const player = await repo.getPlayerByName(name);
    const ok = checkPin(pin, player ? player.pin_hash : null);
    if (!player || !ok) throw new HttpError(401, "Wrong name or PIN.");
    res.setHeader("Set-Cookie", cookie(req, signSession(player.id, secret, MAX_AGE), 60 * 60 * 24 * 30));
    res.json({ me: publicPlayer(player) });
  }));

  app.post("/api/logout", route(async (req, res) => {
    res.setHeader("Set-Cookie", cookie(req, "", 0));
    res.json({ ok: true });
  }));

  app.get("/api/state", route(async (req, res) => {
    const me = await requireUser(req);
    res.json({ me, board: await prepareBoard() });
  }));

  app.post("/api/events/:id/pick", route(async (req, res) => {
    const me = await requireUser(req);
    await actions.makePick(me, req.params.id, req.body || {});
    res.json({ board: await publish() });
  }));

  app.post("/api/events/:id/captain", route(async (req, res) => {
    const me = await requireUser(req);
    await actions.setCaptain(me, req.params.id, req.body || {});
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/events", route(async (req, res) => {
    await requireAdmin(req);
    const id = await actions.createEvent(req.body || {});
    res.json({ id, board: await publish() });
  }));

  app.put("/api/admin/events/:id", route(async (req, res) => {
    await requireAdmin(req);
    await actions.updateEvent(req.params.id, req.body || {});
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/events/:id/bouts", route(async (req, res) => {
    await requireAdmin(req);
    const id = await actions.addBout(req.params.id, req.body || {});
    res.json({ id, board: await publish() });
  }));

  app.put("/api/admin/bouts/:id", route(async (req, res) => {
    await requireAdmin(req);
    await actions.updateBout(req.params.id, req.body || {});
    res.json({ board: await publish() });
  }));

  app.delete("/api/admin/bouts/:id", route(async (req, res) => {
    await requireAdmin(req);
    await actions.deleteBout(req.params.id);
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/import", route(async (req, res) => {
    await requireAdmin(req);
    const body = req.body || {};
    const payload = typeof body.raw === "string" ? JSON.parse(body.raw) : body;
    const results = await actions.importPayload(payload);
    res.json({ results, board: await publish() });
  }));

  app.post("/api/admin/events/:id/open-draft", route(async (req, res) => {
    await requireAdmin(req);
    await actions.openDraft(req.params.id);
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/events/:id/start-draft", route(async (req, res) => {
    await requireAdmin(req);
    await actions.startDraftEarly(req.params.id);
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/events/:id/reshuffle", route(async (req, res) => {
    await requireAdmin(req);
    await actions.reshuffle(req.params.id);
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/events/:id/reset-draft", route(async (req, res) => {
    await requireAdmin(req);
    await actions.resetDraft(req.params.id, req.body?.confirm);
    res.json({ board: await publish() });
  }));

  app.put("/api/admin/events/:id/slots/:pick", route(async (req, res) => {
    await requireAdmin(req);
    await actions.setSlot(req.params.id, req.params.pick, req.body || {});
    res.json({ board: await publish() });
  }));

  app.delete("/api/admin/events/:id/slots/:pick", route(async (req, res) => {
    await requireAdmin(req);
    await actions.clearSlot(req.params.id, req.params.pick);
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/events/:id/lock-captains", route(async (req, res) => {
    await requireAdmin(req);
    await actions.lockCaptains(req.params.id);
    res.json({ board: await publish() });
  }));

  app.put("/api/admin/bouts/:id/result", route(async (req, res) => {
    await requireAdmin(req);
    await actions.saveResult(req.params.id, req.body || {});
    res.json({ board: await publish() });
  }));

  app.delete("/api/admin/bouts/:id/result", route(async (req, res) => {
    await requireAdmin(req);
    await actions.clearResult(req.params.id);
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/events/:id/finalize", route(async (req, res) => {
    await requireAdmin(req);
    await actions.finalizeEvent(req.params.id);
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/events/:id/reopen", route(async (req, res) => {
    await requireAdmin(req);
    await actions.reopenEvent(req.params.id);
    res.json({ board: await publish() });
  }));

  app.put("/api/admin/settings", route(async (req, res) => {
    await requireAdmin(req);
    await actions.saveSettings(req.body || {});
    res.json({ board: await publish() });
  }));

  app.put("/api/admin/pins", route(async (req, res) => {
    await requireAdmin(req);
    await actions.setPin(req.body || {});
    res.json({ board: await publish() });
  }));

  app.post("/api/admin/finalists", route(async (req, res) => {
    await requireAdmin(req);
    await actions.lockFinalists();
    res.json({ board: await publish() });
  }));

  app.delete("/api/admin/finalists", route(async (req, res) => {
    await requireAdmin(req);
    await actions.clearFinalists();
    res.json({ board: await publish() });
  }));

  app.put("/api/admin/champion", route(async (req, res) => {
    await requireAdmin(req);
    await actions.setChampion(req.body || {});
    res.json({ board: await publish() });
  }));

  app.delete("/api/admin/champion", route(async (req, res) => {
    await requireAdmin(req);
    await actions.clearChampion();
    res.json({ board: await publish() });
  }));

  const dist = path.join(ROOT, "client", "dist");
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith("index.html")) res.setHeader("Cache-Control", "no-cache");
      },
    }));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api")) return next();
      res.sendFile(path.join(dist, "index.html"));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });
  wss.on("connection", (socket, req) => {
    ready
      .then(async () => {
        const me = await currentUser(req);
        if (!me) {
          socket.close(4001, "auth");
          return;
        }
        clients.add(socket);
        socket.send(JSON.stringify({ type: "state", board: await prepareBoard() }));
      })
      .catch(() => socket.close(1011, "boot"));
    socket.on("close", () => clients.delete(socket));
  });

  return {
    app,
    server,
    ready,
    async close() {
      for (const socket of clients) socket.close();
      wss.close();
      if (server.listening) {
        await new Promise((resolve) => server.close(resolve));
      }
      try {
        const client = await ready;
        client.close();
      } catch {
        /* boot failed before a client existed */
      }
    },
  };
}
