import { useEffect, useState } from "react";
import { Admin } from "./Admin.jsx";
import { Card } from "./Card.jsx";
import { Draft } from "./Draft.jsx";
import { History } from "./History.jsx";
import { Home } from "./Home.jsx";
import { LeagueProvider, useLeague } from "./league.jsx";
import { Login } from "./Login.jsx";
import { Scores } from "./Scores.jsx";
import { Standings } from "./Standings.jsx";
import { Wordmark } from "./ui.jsx";

export function App() {
  return (
    <LeagueProvider>
      <Shell />
    </LeagueProvider>
  );
}

function Shell() {
  const { me, board, live, toast, logout, wakeNote, load } = useLeague();
  const { path, go } = usePath();
  if (me === undefined || (me && !board)) {
    return (
      <main className="splash">
        <Wordmark />
        <p className="boot-status">{wakeNote}</p>
        {wakeNote.startsWith("Still") ? (
          <button type="button" className="primary boot-retry" onClick={() => load()}>Try again</button>
        ) : null}
      </main>
    );
  }
  if (!me) return <Login />;
  const page = path === "/draft" ? <Draft />
    : path === "/card" ? <Card />
    : path === "/scores" ? <Scores />
    : path === "/standings" ? <Standings go={go} />
    : path === "/history" ? <History go={go} />
    : path === "/admin" ? <Admin />
    : <Home go={go} />;
  return (
    <div className="app">
      <header className="top">
        <button type="button" className="brand" onClick={() => go("/")}>
          <Wordmark />
        </button>
        <div className="top-actions">
          <span className={live ? "live-dot on" : "live-dot"} title={live ? "Live" : "Reconnecting"} aria-label={live ? "Live updates on" : "Reconnecting"} />
          {me.isAdmin ? <button type="button" className={path === "/admin" ? "ghost on" : "ghost"} onClick={() => go("/admin")}>Admin</button> : null}
          <button type="button" className="ghost" onClick={logout}>Log out</button>
        </div>
      </header>
      {toast ? <p className={toast.kind === "ok" ? "toast ok" : "toast"} role="status">{toast.text}</p> : null}
      <main>{page}</main>
      <nav className="tabs">
        <Tab path="/" label="Home" current={path} go={go} icon="home" />
        <Tab path="/draft" label="Draft" current={path} go={go} icon="draft" />
        <Tab path="/card" label="Card" current={path} go={go} icon="card" />
        <Tab path="/scores" label="Live" current={path} go={go} icon="live" />
        <Tab path="/standings" label="Ranks" current={path} go={go} icon="ranks" />
      </nav>
    </div>
  );
}

function Tab({ path, label, current, go, icon }) {
  const active = current === path;
  return (
    <button type="button" className={active ? "tab on" : "tab"} onClick={() => go(path)} aria-current={active ? "page" : undefined}>
      <Icon name={icon} />
      {label}
    </button>
  );
}

function Icon({ name }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" };
  if (name === "home") return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M4 11.5 12 4l8 7.5V20H4z" /></svg>;
  if (name === "draft") return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M6 5h12M6 12h12M6 19h8" /></svg>;
  if (name === "card") return <svg viewBox="0 0 24 24" aria-hidden="true"><rect {...common} x="4" y="3" width="16" height="18" rx="2" /><path {...common} d="M8 8h8M8 12h8M8 16h5" /></svg>;
  if (name === "live") return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M5 16V8m4.5 10V6m4.5 12v-6m4.5 8V4" /></svg>;
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M5 19V9m7 10V5m7 14v-7" /></svg>;
}

function usePath() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  function go(next) {
    if (next !== window.location.pathname) window.history.pushState({}, "", next);
    setPath(next);
    window.scrollTo(0, 0);
  }
  return { path, go };
}
