import type { Doc } from "../../server/data/model.ts";
import type { Goal } from "../../server/progress/profile.ts";
import { amount, capital, measureName, shortDay, spoken, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Correctable } from "../screens/Known.tsx";

/** Where they want to go: in words first, then as figures. */
export function Goals() {
  const { data, reload } = useApi<{ aim: Doc | null; goals: Goal[] }>("goals");
  if (!data || (!data.aim && !data.goals.length)) return null;
  return (
    <>
      <h2 className="group">{t.goals.title}</h2>
      <section className="goals">
        {data.aim && <div><h3>{data.aim.title}</h3><Correctable doc={data.aim} onChange={reload} brief="undated" /></div>}
        {data.goals.map((g) => <Figure key={`${g.name}${g.subject}`} goal={g} />)}
      </section>
    </>
  );
}

function Figure({ goal: g }: { goal: Goal }) {
  const shown = (value: number) => spoken({ name: g.name, value, unit: g.unit });
  // Over a week or a month, the bar fills with what is done so far.
  const far = g.per ? (g.so_far === null || g.per === "day" ? null : Math.min(1, g.so_far / g.value)) : g.progress;
  const now = g.per ? (g.per === "day" ? g.now : (g.so_far ?? 0)) : g.now;
  const wanted = [g.max === null ? shown(g.value) : t.range(g.unit === "min" ? shown(g.value) : amount(g.value), shown(g.max)), g.per && t.goals.per[g.per]].filter(Boolean).join(" ");
  return (
    <div>
      <p className="toward"><span>{measureName(g, true)}</span><b>{now === null ? "–" : shown(now)}</b></p>
      {far !== null && <progress max={1} value={far} aria-label={measureName(g)} />}
      <p className="note">{[capital(t.goals.toward(wanted)), g.per && g.per !== "day" && g.now !== null && t.goals.lately(shown(g.now)), !g.per && g.max === null && g.start !== null && g.start !== g.value && t.goals.started(shown(g.start)), g.by && t.goals.by(shortDay(g.by))].filter(Boolean).join(" · ")}</p>
    </div>
  );
}
