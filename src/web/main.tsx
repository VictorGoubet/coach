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
import { type Back, Session } from "./Session.tsx";
import { Settings } from "./Settings.tsx";
import { Share } from "./Share.tsx";
import { ChoosePassword } from "./Start.tsx";
import "./style.css";
import { Today } from "./Today.tsx";
import { Stats } from "./Trends.tsx";

const TABS = ["today", "program", "trends", "me"] as const;
/** These open from a tab, without one of their own. */
const UNDER = { next: "program", agreed: "program", history: "trends", photos: "me", known: "me", rank: "me", share: "me", settings: "me", session: "program", planned: "today" } as const;
const SCREENS = [...TABS, "next", "agreed", "history", "photos", "known", "rank", "share", "settings", "session", "planned"] as const;
/** "#session-2" opens the second session of the program, "#planned-12" one planned item. */
const currentScreen = () => {
  const [name, id = ""] = location.hash.slice(1).split("-");
  return { tab: SCREENS.find((s) => s === name) ?? "today", id } as const;
};

/** "#start-…" comes from `bin/coach open`, and works once. */
const startCode = () => location.hash.match(/^#start-(\w+)$/)?.[1];

function App() {
  const [code, setCode] = useState(startCode);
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
  if (code) return <ChoosePassword code={code} onDone={() => (history.replaceState(null, "", "#today"), setSignedOut(false), setCode(undefined))} />;
  return signedOut ? <Login onDone={() => setSignedOut(false)} /> : <Pages onSignOut={() => setSignedOut(true)} />;
}

function Pages({ onSignOut }: { onSignOut: () => void }) {
  const [{ tab, id }, setTab] = useState(currentScreen);
  const [last, setLast] = useState<Back>("today");
  const { data: person } = useApi<Person>("person");
  useEffect(() => {
    if (person) setLanguage(person.language);
  }, [person]);
  useEffect(() => {
    const onTab = () => {
      const next = currentScreen();
      if (next.tab === "today" || next.tab === "program" || next.tab === "next" || next.tab === "agreed") setLast(next.tab);
      setTab(next);
      scrollTo(0, 0);
    };
    addEventListener("hashchange", onTab);
    return () => removeEventListener("hashchange", onTab);
  }, []);
  const from = tab === "session" || tab === "planned" ? last : null;
  const under = from ? (from === "today" ? "today" : "program") : (tab in UNDER ? UNDER[tab as keyof typeof UNDER] : tab);
  return (
    <>
      <main key={under === "trends" ? under : `${tab}${id}`}>
        {tab === "today" && <Today />}
        {(tab === "program" || tab === "next" || tab === "agreed") && <Program shown={tab} />}
        {under === "trends" && <Stats journal={tab === "history"} />}
        {tab === "known" && <Known />}
        {tab === "photos" && <Photos />}
        {tab === "me" && <Me />}
        {tab === "rank" && <Ranks />}
        {tab === "share" && <Share />}
        {from && <Session from={tab === "session" ? "program" : "planned"} id={id} back={from} />}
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
