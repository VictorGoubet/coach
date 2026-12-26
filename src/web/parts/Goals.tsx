import type { Doc } from "../../server/data/model.ts";
import type { Goal } from "../../server/progress/profile.ts";
import { amount, capital, measureName, shortDay, spoken, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Correctable } from "../screens/Known.tsx";
import { Aimed } from "../ui/Aimed.tsx";

/** Where they want to go, in words then as figures, and apart, what they keep to on the way. */
export function Goals() {
  const { data, reload } = useApi<{ aim: Doc | null; goals: Goal[] }>("goals");
  if (!data) return null;
  const [ends, means] = [data.goals.filter((g) => !g.per), data.goals.filter((g) => g.per)];
  const figures = (goals: Goal[]) => goals.map((g) => <Figure key={`${g.name}${g.subject}`} goal={g} />);
  return (
    <>
      {(data.aim || ends.length > 0) && (
        <>
          <h2 className="group">{t.goals.title}</h2>
          <section className="goals">
            {data.aim && <div><h3>{data.aim.title}</h3><Correctable doc={data.aim} onChange={reload} brief="undated" /></div>}
            {figures(ends)}
          </section>
        </>
      )}
      {means.length > 0 && <><h2 className="group">{t.goals.means}</h2><section className="goals">{figures(means)}</section></>}
    </>
  );
}

function Figure({ goal: g }: { goal: Goal }) {
  const shown = (value: number) => spoken({ name: g.name, value, unit: g.unit });
  const wanted = g.max === null ? shown(g.value) : t.range(g.unit === "min" ? shown(g.value) : amount(g.value), shown(g.max));
  const rhythm = g.per && t.goals.per[g.per];
  const lately = g.per && g.now !== null && t.goals.lately(shown(g.now));
  // Over a week or a month, the bar fills with what is done so far.
  const now = g.per ? g.so_far ?? 0 : g.now;
  const far = g.per ? (g.so_far === null ? null : Math.min(1, g.so_far / g.value)) : g.progress;
  // A day is read on its own screen, and what nobody measured has only its goal to show.
  if (g.per === "day" || now === null)
    return (
      <div>
        <p className="toward"><span>{measureName(g, true)}</span><b>{wanted}</b></p>
        {g.per && g.now !== null && <Aimed low={g.now} high={g.now} from={g.value} to={g.max ?? g.value} />}
        <p className="note">{[capital(g.per ? rhythm! : t.goals.unmeasured), lately, g.by && t.goals.by(shortDay(g.by))].filter(Boolean).join(" · ")}</p>
      </div>
    );
  return (
    <div>
      <p className="toward"><span>{measureName(g, true)}</span><b>{shown(now)}</b></p>
      {far !== null && <progress max={1} value={far} aria-label={measureName(g)} />}
      <p className="note">{[capital(rhythm ? t.goals.out_of(`${wanted} ${rhythm}`) : t.goals.toward(wanted)), lately, !g.per && g.max === null && g.start !== null && g.start !== g.value && t.goals.started(shown(g.start)), g.by && t.goals.by(shortDay(g.by))].filter(Boolean).join(" · ")}</p>
    </div>
  );
}
