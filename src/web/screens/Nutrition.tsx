import { useState } from "react";
import type { Eaten, Nutrition as Found } from "../../server/page/nutrition.ts";
import { addDays } from "../../server/time.ts";
import { amount, capital, dayMonth, measureName, rounded, useApi, weekdayDay, weekdayLetter } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Chart } from "../parts/Chart.tsx";
import { Dishes } from "../parts/Dishes.tsx";
import { Noted } from "../parts/Noted.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Dot, Waiting } from "../ui/State.tsx";
import { Correctable } from "./Known.tsx";

/** An estimate to the nearest calorie would lie. */
const whole = (n: number) => amount(Math.abs(n) >= 200 ? Math.round(n / 10) * 10 : rounded(n));
const range = (low: number, high: number, unit: string) => `${low < high ? t.range(whole(low), whole(high)) : whole(low)} ${unit}`.trimEnd();

/** What they told of what they eat. The coach does the counting: nothing is typed here. */
export function Nutrition() {
  const { data, error, reload } = useApi<Found>("nutrition");
  const [chosen, setChosen] = useState<string | null>(null);
  if (!data) return <Waiting data={data} error={error} />;
  const { days, figures, dishes, energy, plan, today } = data;
  const shown = days.find((d) => d.day === (chosen ?? today))!;
  const told = figures.some((f) => f.stats.buckets.length) || days.some((d) => d.meals.length);
  const of = (f: Eaten) => f.stats.buckets.find((b) => b.start === shown.day);
  const counted = figures.some(of);
  if (!told && !figures.length && !dishes.length && !plan)
    return (
      <>
        <header><h1>{t.tabs.nutrition}</h1></header>
        <section className="nothing"><Icon name="nutrition" /><h2>{t.nutrition.none}</h2><p className="note">{t.nutrition.empty}</p></section>
        {energy && <Burned energy={energy} />}
      </>
    );
  return (
    <>
      <header>
        <p>{capital([shown.day === today ? t.today : shown.day === addDays(today, -1) && t.yesterday, dayMonth(shown.day)].filter(Boolean).join(", "))}</p>
        <h1>{t.tabs.nutrition}</h1>
      </header>

      <div className="week">
        {days.map((d) => (
          <button key={d.day} onClick={() => setChosen(d.day)} aria-pressed={d.day === shown.day} aria-current={d.day === today ? "date" : undefined} aria-label={`${weekdayDay(d.day)}, ${d.meals.map((e) => e.title).join(", ") || t.nutrition.none}`}>
            <span>{weekdayLetter(d.day)}</span>
            <b>{Number(d.day.slice(8))}</b>
            <i>{d.meals.length > 0 && <Dot state={d.complete ? "confirmed" : "supposed"} />}</i>
          </button>
        ))}
      </div>

      {counted ? (
        <section className="eaten">
          {figures.map((f) => <Counted key={f.measure.id} eaten={f} figure={of(f)} />)}
          <p className="note">{shown.complete ? t.nutrition.complete : shown.day === today ? t.nutrition.going : t.nutrition.partial}</p>
        </section>
      ) : !shown.meals.length && !shown.planned.length && <section><p><b>{t.nutrition.none}</b></p><p className="note">{t.nutrition.unknown}</p></section>}

      {(shown.meals.length > 0 || shown.planned.length > 0) && (
        <section className="noted">
          <h3>{t.nutrition.meals}</h3>
          {shown.meals.map((e) => <Noted key={e.id} entry={e} photos={e.photos} meal />)}
          {shown.planned.map((p) => <div key={`p${p.id}`}><i><Icon name="program" /></i><span><span className="note">{[t.states.planned, p.time].filter(Boolean).join(" · ")}</span><b>{p.title}</b></span></div>)}
        </section>
      )}

      {plan && <><h2 className="group">{t.nutrition.plan}</h2><section><Correctable doc={plan} onChange={reload} brief="undated" /></section></>}
      <Lately figures={figures.filter((f) => f.stats.buckets.length > 1)} />
      <Dishes dishes={dishes} />
      {energy && <Burned energy={energy} />}
    </>
  );
}

/** A figure of the day, as a range, next to what they agreed on. */
function Counted({ eaten: { measure, target }, figure }: { eaten: Eaten; figure: Eaten["stats"]["buckets"][number] | undefined }) {
  const value = figure?.value ?? null;
  const [low, high] = [figure?.low ?? value ?? 0, figure?.high ?? value ?? 0];
  const [from, to] = target ? [target.value, target.max ?? target.value] : [0, 0];
  const full = Math.max(high, to) * 1.08 || 1;
  const at = (n: number) => `${(100 * n) / full}%`;
  return (
    <div>
      <p><span>{measureName({ ...measure, key: null })}</span><b>{value === null ? "–" : whole(value)} <small>{measure.unit}</small></b></p>
      {target && value !== null && (
        <div className="intake" aria-hidden="true">
          <i className="done" style={{ width: at(low) }} />
          <i className="maybe" style={{ left: at(low), width: at(high - low) }} />
          <i className="target" style={{ left: at(from), width: `max(4px, ${at(to - from)})` }} />
        </div>
      )}
      <p className="note">{[low < high && t.between(whole(low), whole(high)), target && t.nutrition.aim(range(from, to, measure.unit))].filter(Boolean).join(" · ")}</p>
    </div>
  );
}

/** Four weeks, one figure at a time. */
function Lately({ figures }: { figures: Eaten[] }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const shown = figures.find((f) => f.measure.id === chosen) ?? figures[0];
  if (!shown) return null;
  const { average, measure, stats } = shown;
  return (
    <>
      <h2 className="group">{t.nutrition.lately}</h2>
      {figures.length > 1 && <div className="chips">{figures.map(({ measure: m }) => <button key={m.id} aria-pressed={m.id === measure.id} onClick={() => setChosen(m.id)}>{measureName({ ...m, key: null })}</button>)}</div>}
      <section className="with-figures">
        <Chart key={measure.id} type="bars" by="day" stats={stats} />
        <p className="note">{average ? t.nutrition.average(range(average.low, average.high, measure.unit), average.days) : t.nutrition.no_average}</p>
      </section>
    </>
  );
}

function Burned({ energy: { days, sport } }: { energy: NonNullable<Found["energy"]> }) {
  return (
    <>
      <h2 className="group">{t.nutrition.burned}</h2>
      <section className="rows">
        {(["seated", "standing"] as const).map((life) => <div key={life}><p><b>{range(...days[life], "kcal")}</b><span className="note">{t.nutrition.life[life]}</span></p></div>)}
        {sport !== null && <div><p><b>+ {whole(sport)} kcal</b><span className="note">{t.nutrition.sport}</span></p></div>}
      </section>
      <p className="note">{t.nutrition.burned_note}</p>
    </>
  );
}
