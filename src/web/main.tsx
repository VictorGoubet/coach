import { StrictMode, useEffect, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Person } from "../server/data/model.ts";
import { askAhead, changed } from "./lib/answers.ts";
import { api, startAfresh, useApi } from "./lib/client.ts";
import { setLanguage, t } from "./lib/language.ts";
import { Known } from "./screens/Known.tsx";
import { Me } from "./screens/Me.tsx";
import { Nutrition } from "./screens/Nutrition.tsx";
import { Photos } from "./screens/Photos.tsx";
import { Program } from "./screens/Program.tsx";
import { Ranks } from "./screens/Rank.tsx";
import { TapeGuide } from "./screens/Tape.tsx";
import { Entry } from "./screens/Entry.tsx";
import { Session } from "./screens/Session.tsx";
import { Settings } from "./screens/Settings.tsx";
import { Share } from "./screens/Share.tsx";
import { ChoosePassword, Login } from "./screens/Start.tsx";
import { Today } from "./screens/Today.tsx";
import { Stats } from "./screens/Trends.tsx";
import "./style.css";
import { Icon } from "./ui/Icon.tsx";

const TABS = ["today", "program", "nutrition", "trends", "me"] as const;
/** These open from a tab, without one of their own. */
const UNDER = { rhythm: "program", agreed: "program", intake: "nutrition", diet: "nutrition", history: "trends", photos: "me", known: "me", rank: "me", tape: "me", share: "me", settings: "me" } as const;
/** One thing seen in full, under whatever screen it was opened from. */
const OPENED = ["session", "planned", "entry"] as const;
const SCREENS = [...TABS, ...(Object.keys(UNDER) as (keyof typeof UNDER)[]), ...OPENED] as const;
type Screen = (typeof SCREENS)[number];
const opened = (screen: Screen) => (OPENED as readonly Screen[]).includes(screen);
/** "#session-2" opens the second session of the program, "#session-2@2027-01-04" as it stands that day, "#planned-12" one planned item, "#entry-12" what was done. */
const currentScreen = () => {
  const [, name, id = ""] = location.hash.match(/^#(\w*)-?(.*)$/) ?? [];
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
  const [last, setLast] = useState<Screen>(opened(tab) ? "today" : tab);
  const { data: person } = useApi<Person>("person");
  useEffect(() => {
    if (person) setLanguage(person.language);
  }, [person]);
  // Told to the coach meanwhile, it is there whichever tab they open.
  useEffect(() => {
    const onReturn = () => document.visibilityState === "visible" && changed(api);
    askAhead(api);
    // Before the screens ask again themselves.
    document.addEventListener("visibilitychange", onReturn, true);
    return () => document.removeEventListener("visibilitychange", onReturn, true);
  }, []);
  useEffect(() => {
    const onTab = () => {
      const next = currentScreen();
      if (!opened(next.tab)) setLast(next.tab);
      setTab(next);
      scrollTo(0, 0);
    };
    addEventListener("hashchange", onTab);
    return () => removeEventListener("hashchange", onTab);
  }, []);
  const listed = opened(tab) ? last : tab;
  const under = listed in UNDER ? UNDER[listed as keyof typeof UNDER] : listed;
  const from = last === "history" ? t.trends.journal : t.tabs[under as (typeof TABS)[number]];
  return (
    <>
      <main key={!opened(tab) && under === "trends" ? under : `${tab}${id}`}>
        {tab === "today" && <Today />}
        {(tab === "program" || tab === "rhythm" || tab === "agreed") && <Program shown={tab} />}
        {(tab === "nutrition" || tab === "intake" || tab === "diet") && <Nutrition shown={tab} />}
        {!opened(tab) && under === "trends" && <Stats journal={tab === "history"} />}
        {tab === "known" && <Known />}
        {tab === "photos" && <Photos />}
        {tab === "me" && <Me />}
        {tab === "rank" && <Ranks />}
        {tab === "tape" && <TapeGuide />}
        {tab === "share" && <Share />}
        {tab === "entry" && <Entry id={Number(id)} from={from} onClose={() => { location.hash = last; }} />}
        {(tab === "session" || tab === "planned") && <Session kind={tab === "session" ? "program" : "planned"} id={id} from={from} back={last} />}
        {tab === "settings" && <Settings onSignOut={onSignOut} />}
      </main>
      <nav>
        {TABS.map((name) => (
          <a key={name} href={`#${name}`} aria-current={name === under ? "page" : undefined} onClick={startAfresh}><Icon name={name} />{t.tabs[name]}</a>
        ))}
      </nav>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
