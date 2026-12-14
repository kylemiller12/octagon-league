import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

const LeagueContext = createContext(null);

export function useLeague() {
  return useContext(LeagueContext);
}

export function focusEvent(board) {
  if (!board?.events?.length) return null;
  const open = board.events.filter((event) => event.phase !== "final");
  const list = open.length ? open : board.events;
  return [...list].sort((a, b) => a.eventDate.localeCompare(b.eventDate) || a.leagueNumber - b.leagueNumber)[0];
}

export function LeagueProvider({ children }) {
  const [me, setMe] = useState(undefined);
  const [board, setBoard] = useState(null);
  const [live, setLive] = useState(false);
  const [toast, setToast] = useState(null);
  const [eventId, setEventId] = useState(null);
  const [wakeNote, setWakeNote] = useState("Waking up the league…");

  const load = useCallback(async () => {
    const waits = [0, 1000, 2000, 4000, 8000];
    for (let attempt = 0; attempt < waits.length; attempt += 1) {
      if (waits[attempt]) await new Promise((resolve) => setTimeout(resolve, waits[attempt]));
      try {
        const res = await fetch("/api/state", { credentials: "same-origin" });
        if (res.status === 401) {
          setMe(null);
          setBoard(null);
          return;
        }
        if (!res.ok) continue;
        const data = await res.json();
        setMe(data.me);
        setBoard(data.board);
        setWakeNote("Waking up the league…");
        return;
      } catch {
        /* the host is still spinning up */
      }
    }
    setWakeNote("Still waking up. Free hosting can take a minute after the league has been idle.");
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!me) return undefined;
    let socket;
    let timer;
    let stop = false;
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${proto}://${location.host}/ws`);
      socket.onopen = () => setLive(true);
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.type === "state") setBoard(message.board);
      };
      socket.onclose = () => {
        setLive(false);
        if (!stop) timer = setTimeout(connect, 1500);
      };
    };
    connect();
    return () => {
      stop = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, [me?.id]);

  useEffect(() => {
    if (!me) return undefined;
    const onVis = () => {
      if (document.visibilityState === "visible") load().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [me, load]);

  const event = useMemo(
    () => board?.events.find((item) => item.id === eventId) || focusEvent(board),
    [board, eventId],
  );

  async function login(name, pin) {
    const res = await fetch("/api/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, pin }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Wrong name or PIN.");
    setMe(data.me);
    setToast(null);
    await load();
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
    setMe(null);
    setBoard(null);
    setLive(false);
  }

  async function act(path, { method = "POST", body } = {}) {
    const res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed.");
    if (data.board) setBoard(data.board);
    return data;
  }

  async function run(fn) {
    try {
      setToast(null);
      return await fn();
    } catch (error) {
      setToast({ kind: "bad", text: error.message });
      return null;
    }
  }

  return (
    <LeagueContext.Provider
      value={{ me, board, live, toast, setToast, event, setEventId, login, logout, act, run, load, wakeNote }}
    >
      {children}
    </LeagueContext.Provider>
  );
}
