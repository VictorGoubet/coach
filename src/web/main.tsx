import { type FormEvent, StrictMode, useEffect, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Person } from "../server/store.ts";
import { api, useApi } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { setLanguage, t } from "./language.ts";
import { Known } from "./Known.tsx";
import { Me } from "./Me.tsx";
import { Program } from "./Program.tsx";
import { Photos } from "./Photos.tsx";
import { Ranks } from "./Rank.tsx";
import { Settings } from "./Settings.tsx";
import { Share } from "./Share.tsx";
import "./style.css";
import { Today } from "./Today.tsx";
import { Stats } from "./Trends.tsx";

const TABS = ["today", "program", "trends", "me"] as const;
/** These open from a tab, without one of their own. */
const UNDER = { history: "trends", photos: "me", known: "me", rank: "me", share: "me", settings: "me" } as const;
const SCREENS = [...TABS, "history", "photos", "known", "rank", "share", "settings"] as const;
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
  const under = tab in UNDER ? UNDER[tab as keyof typeof UNDER] : tab;
  return (
    <>
      <main key={under === "trends" ? under : tab}>
        {tab === "today" && <Today />}
        {tab === "program" && <Program />}
        {under === "trends" && <Stats journal={tab === "history"} />}
        {tab === "known" && <Known />}
        {tab === "photos" && <Photos />}
        {tab === "me" && <Me />}
        {tab === "rank" && <Ranks />}
        {tab === "share" && <Share />}
        {tab === "settings" && <Settings onSignOut={onSignOut} />}
      </main>
      <nav>
        {TABS.map((name) => (
          <a key={name} href={`#${name}`} aria-current={name === under ? "page" : undefined}><Icon name={name} />{t.tabs[name]}</a>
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
