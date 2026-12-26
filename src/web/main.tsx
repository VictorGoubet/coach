import { StrictMode, useEffect, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Person } from "../server/data/model.ts";
import { useApi } from "./lib/client.ts";
import { setLanguage, t } from "./lib/language.ts";
import { Known } from "./screens/Known.tsx";
import { Me } from "./screens/Me.tsx";
import { Nutrition } from "./screens/Nutrition.tsx";
import { Photos } from "./screens/Photos.tsx";
import { Program } from "./screens/Program.tsx";
import { Ranks } from "./screens/Rank.tsx";
import { TapeGuide } from "./screens/Tape.tsx";
import { Detail } from "./screens/History.tsx";
import { type Back, Session } from "./screens/Session.tsx";
import { Settings } from "./screens/Settings.tsx";
import { Share } from "./screens/Share.tsx";
import { ChoosePassword, Login } from "./screens/Start.tsx";
import { Today } from "./screens/Today.tsx";
import { Stats } from "./screens/Trends.tsx";
import "./style.css";
import { Icon } from "./ui/Icon.tsx";

const TABS = ["today", "program", "nutrition", "trends", "me"] as const;
/** These open from a tab, without one of their own. */
const UNDER = { next: "program", agreed: "program", history: "trends", photos: "me", known: "me", rank: "me", tape: "me", share: "me", settings: "me" } as const;
const SCREENS = [...TABS, ...(Object.keys(UNDER) as (keyof typeof UNDER)[]), "session", "planned", "entry"] as const;
/** "#session-2" opens the second session of the program, "#planned-12" one planned item, "#entry-12" what was done. */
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
  const from = tab === "session" || tab === "planned" || tab === "entry" ? last : null;
  const under = from ? (from === "today" ? "today" : "program") : (tab in UNDER ? UNDER[tab as keyof typeof UNDER] : tab);
  return (
    <>
      <main key={under === "trends" ? under : `${tab}${id}`}>
        {tab === "today" && <Today />}
        {(tab === "program" || tab === "next" || tab === "agreed") && <Program shown={tab} />}
        {tab === "nutrition" && <Nutrition />}
        {under === "trends" && <Stats journal={tab === "history"} />}
        {tab === "known" && <Known />}
        {tab === "photos" && <Photos />}
        {tab === "me" && <Me />}
        {tab === "rank" && <Ranks />}
        {tab === "tape" && <TapeGuide />}
        {tab === "share" && <Share />}
        {from && tab === "entry" && <Detail id={Number(id)} from={t.tabs[from === "today" ? "today" : "program"]} onClose={() => { location.hash = from; }} />}
        {from && tab !== "entry" && <Session from={tab === "session" ? "program" : "planned"} id={id} back={from} />}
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

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
