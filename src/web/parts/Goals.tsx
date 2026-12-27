import type { Goal } from "../../server/progress/profile.ts";
import { amount, capital, measureName, shortDay, spoken, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Text } from "../ui/Text.tsx";

/** Where they want to go: in words first, then as figures. */
export function Goals() {
  const { data } = useApi<{ words: { title: string; text: string }[]; goals: Goal[] }>("goals");
  if (!data || (!data.words.length && !data.goals.length)) return null;
  return (
    <>
      <h2 className="group">{t.goals.title}</h2>
      <section className="goals">
        {data.words.map((g) => <div key={g.title}><h3>{g.title}</h3><Text>{g.text}</Text></div>)}
        {data.goals.map((g) => <Figure key={`${g.name}${g.subject}`} goal={g} />)}
      </section>
    </>
  );
}

function Figure({ goal: g }: { goal: Goal }) {
  const shown = (value: number) => spoken({ name: g.name, value, unit: g.unit });
  const wanted = g.max === null ? shown(g.value) : t.range(g.unit === "min" ? shown(g.value) : amount(g.value), shown(g.max));
  const about = [
    capital(g.now === null ? t.goals.unmeasured : t.goals.toward(wanted)),
    g.now !== null && g.max === null && g.start !== null && g.start !== g.value && t.goals.started(shown(g.start)),
    g.by && t.goals.by(shortDay(g.by)),
  ];
  return (
    <div>
      <p className="toward"><span>{measureName(g, true)}</span><b>{g.now === null ? wanted : shown(g.now)}</b></p>
      {g.progress !== null && <progress max={1} value={g.progress} aria-label={measureName(g)} />}
      <p className="note">{about.filter(Boolean).join(" · ")}</p>
    </div>
  );
}
