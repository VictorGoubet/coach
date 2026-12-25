import { type FormEvent, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./client.ts";
import { History } from "./History.tsx";
import { Icon } from "./Icon.tsx";
import { Me } from "./Me.tsx";
import { Photos } from "./Photos.tsx";
import "./style.css";
import { Today } from "./Today.tsx";

const TABS = { suivi: "Suivi", historique: "Historique", photos: "Photos", moi: "Moi" } as const;
type Tab = keyof typeof TABS;
const currentTab = (): Tab => (location.hash.slice(1) in TABS ? (location.hash.slice(1) as Tab) : "suivi");

function App() {
  const [tab, setTab] = useState(currentTab);
  const [signedOut, setSignedOut] = useState(false);
  useEffect(() => {
    const onTab = () => (setTab(currentTab()), scrollTo(0, 0));
    const onSignedOut = () => setSignedOut(true);
    addEventListener("hashchange", onTab);
    addEventListener("signed-out", onSignedOut);
    return () => {
      removeEventListener("hashchange", onTab);
      removeEventListener("signed-out", onSignedOut);
    };
  }, []);
  if (signedOut) return <Login onDone={() => setSignedOut(false)} />;
  return (
    <>
      <main key={tab}>
        {tab === "suivi" && <Today />}
        {tab === "historique" && <History />}
        {tab === "photos" && <Photos />}
        {tab === "moi" && <Me onSignOut={() => setSignedOut(true)} />}
      </main>
      <nav>
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <a key={t} href={`#${t}`} aria-current={t === tab ? "page" : undefined}><Icon name={t} />{TABS[t]}</a>
        ))}
      </nav>
    </>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    api("login", { method: "POST", body: { password } }).then(onDone, (e: Error) => setError(e.message));
  };
  return (
    <form className="login" onSubmit={submit}>
      <img src="/icon.svg" alt="" width="72" height="72" />
      <h1>Coach</h1>
      <input type="text" name="username" autoComplete="username" value="coach" readOnly hidden />
      <input type="password" name="password" placeholder="Mot de passe" aria-label="Mot de passe" autoComplete="current-password" required autoFocus />
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="primary">Entrer</button>
    </form>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
