import type { Goal } from "../server/profile.ts";
import type { Doc } from "../server/store.ts";
import { measureName, shortDay, spoken, useApi } from "./client.ts";
import { Correctable } from "./Known.tsx";
import { t } from "./language.ts";

/** Where they want to go: in words first, then as figures. */
export function Goals() {
  const { data, reload } = useApi<{ aim: Doc | null; goals: Goal[] }>("goals");
  if (!data || (!data.aim && !data.goals.length)) return null;
  return (
    <>
      <h2 className="group">{t.goals.title}</h2>
      {data.aim && <section><h3>{data.aim.title}</h3><Correctable doc={data.aim} onChange={reload} /></section>}
      <section className="rows goals">{data.goals.map((g) => <GoalRow key={`${g.name}${g.subject}`} goal={g} />)}</section>
    </>
  );
}

function GoalRow({ goal: g }: { goal: Goal }) {
  const shown = (value: number) => spoken({ name: g.name, value, unit: g.unit });
  return (
    <div>
      <div>
        <b>{measureName(g, true)}</b>
        <span>{g.now === null || g.per ? "" : `${shown(g.now)} → `}<strong>{g.max === null ? shown(g.value) : t.range(shown(g.value), shown(g.max))}</strong>{g.per && ` ${t.goals.per[g.per]}`}</span>
      </div>
      {g.progress !== null && <progress max={1} value={g.progress} aria-label={measureName(g)} />}
      <p className="note">{[g.per && g.so_far !== null && t.goals.so_far[g.per](shown(g.so_far)), g.per && g.now !== null && t.goals.lately(shown(g.now)), !g.per && g.max === null && g.start !== null && g.start !== g.value && t.goals.started(shown(g.start)), g.by && t.goals.by(shortDay(g.by))].filter(Boolean).join(" · ")}</p>
    </div>
  );
}
