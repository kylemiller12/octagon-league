import { useEffect, useState } from "react";
import { useLeague } from "./league.jsx";
import { Wordmark } from "./ui.jsx";

export function Login() {
  const { login } = useLeague();
  const [players, setPlayers] = useState([]);
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stop = false;
    (async () => {
      for (let attempt = 0; attempt < 6 && !stop; attempt += 1) {
        try {
          const res = await fetch("/api/options");
          if (!res.ok) throw new Error("waking");
          const data = await res.json();
          if (!stop) setPlayers(data.players || []);
          return;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
        }
      }
      if (!stop) setError("Octagon League is still waking up. Try again in a moment.");
    })();
    return () => {
      stop = true;
    };
  }, []);

  function press(key) {
    setError("");
    if (key === "del") setPin((value) => value.slice(0, -1));
    else if (pin.length < 8) setPin((value) => value + key);
  }

  async function submit(event) {
    event?.preventDefault();
    if (!name || pin.length < 4) {
      setError("Choose your name and enter your PIN.");
      return;
    }
    setBusy(true);
    try {
      await login(name, pin);
    } catch (err) {
      setError(err.message);
      setPin("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <Wordmark />
      <p className="login-kicker">Private six-manager league</p>
      <form onSubmit={submit}>
        <div className="name-grid" role="listbox" aria-label="Manager">
          {players.map((player) => (
            <button
              key={player}
              type="button"
              className={name === player ? "name on" : "name"}
              onClick={() => { setName(player); setError(""); }}
              aria-pressed={name === player}
            >
              {player}
            </button>
          ))}
        </div>
        <div className="pin-dots" aria-hidden="true">
          {Array.from({ length: Math.max(4, pin.length) }, (_, index) => (
            <span key={index} className={index < pin.length ? "filled" : ""} />
          ))}
        </div>
        <input
          className="pin-capture"
          inputMode="numeric"
          autoComplete="current-password"
          aria-label="PIN"
          value={pin}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 8))}
        />
        <div className="pad">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "del", "0", "go"].map((key) => (
            <button
              key={key}
              type={key === "go" ? "submit" : "button"}
              className={key === "go" ? "go" : ""}
              onClick={key === "go" ? undefined : () => press(key)}
              disabled={busy || (key === "go" && (!name || pin.length < 4))}
              aria-label={key === "del" ? "Delete" : key === "go" ? "Enter" : key}
            >
              {key === "del" ? "Del" : key === "go" ? "Enter" : key}
            </button>
          ))}
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
      </form>
    </main>
  );
}
