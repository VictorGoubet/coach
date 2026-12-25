import { type FormEvent, StrictMode, useEffect, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Person } from "../server/store.ts";
import { api, useApi } from "./client.ts";
import { History } from "./History.tsx";
import { Icon } from "./Icon.tsx";
import { setLanguage, t } from "./language.ts";
import { Me } from "./Me.tsx";
import { Photos } from "./Photos.tsx";
import { Settings } from "./Settings.tsx";
import "./style.css";
import { Today } from "./Today.tsx";
import { Trends } from "./Trends.tsx";

const TABS = ["today", "trends", "history", "photos", "me"] as const;
/** The settings open from Me, without a tab of their own. */
const SCREENS = [...TABS, "settings"] as const;
const currentScreen = () => SCREENS.find((name) => name === location.hash.slice(1)) ?? "today";

function App() {
  const [signedOut, setSignedOut] = useState(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const onSignedOut = () => setSignedOut(true);
    addEventListener("signed-out", onSignedOut);
    addEventListener("language", redraw);
    return () => {
      removeEventListener("signed-out", onSignedOut);
      removeEventListener("language", redraw);
    };
  }, []);
  return signedOut ? <Login onDone={() => setSignedOut(false)} /> : <Pages onSignOut={() => setSignedOut(true)} />;
}

function Pages({ onSignOut }: { onSignOut: () => void }) {
  const [tab, setTab] = useState(currentScreen);
  const { data: person } = useApi<Person>("person");
  useEffect(() => {
    if (person) setLanguage(person.language);
  }, [person]);
  useEffect(() => {
    const onTab = () => (setTab(currentScreen()), scrollTo(0, 0));
    addEventListener("hashchange", onTab);
    return () => removeEventListener("hashchange", onTab);
  }, []);
  return (
    <>
      <main key={tab}>
        {tab === "today" && <Today />}
        {tab === "trends" && <Trends />}
        {tab === "history" && <History />}
        {tab === "photos" && <Photos />}
        {tab === "me" && <Me />}
        {tab === "settings" && <Settings onSignOut={onSignOut} />}
      </main>
      <nav>
        {TABS.map((name) => (
          <a key={name} href={`#${name}`} aria-current={name === (tab === "settings" ? "me" : tab) ? "page" : undefined}><Icon name={name} />{t.tabs[name]}</a>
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
      <input type="password" name="password" placeholder={t.password} aria-label={t.password} autoComplete="current-password" required autoFocus />
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="primary">{t.enter}</button>
    </form>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
