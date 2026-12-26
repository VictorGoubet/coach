import { useState } from "react";
import type { Eaten, NutritionDay, Range } from "../../server/page/nutrition.ts";
import { amount, measureName, rounded, shortDay } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Curve } from "./Curve.tsx";

/** An estimate to the nearest calorie would lie. */
export const about = (n: number) => amount(Math.abs(n) >= 200 ? Math.round(n / 10) * 10 : rounded(Math.round(n)));
export const wanted = ({ min, max }: Range, unit: string) => `${max === null ? t.nutrition.at_least(`${about(min)} ${unit}`) : min < max ? `${t.range(about(min), about(max))} ${unit}` : `${about(min)} ${unit}`}`;

/** Of the aim: closer than that, an estimate is on it. */
export const SAME = 0.03;
const mean = (values: number[]) => values.reduce((a, x) => a + x, 0) / values.length;
const inside = (n: number, { min, max }: Range) => n >= min && n <= (max ?? Infinity);

/** What was eaten day by day next to what they aim for, one thing at a time. */
export function Intake({ days, figures, quiet }: { days: NutritionDay[]; figures: Eaten[]; quiet: boolean }) {
  const [chosen, setChosen] = useState(figures[0]!.measure.id);
  const figure = figures.find((f) => f.measure.id === chosen) ?? figures[0]!;
  return (
    <section>
      {figures.length > 1 && (
        <div className="segments intake-tabs">
          {figures.map((f) => <button key={f.measure.id} aria-pressed={f === figure} onClick={() => setChosen(f.measure.id)}>{measureName({ ...f.measure, key: null })}</button>)}
        </div>
      )}
      <Against key={figure.measure.id} days={days} figure={figure} />
      {figure.key === "calories" && !figure.target && !quiet && <p className="note">{t.nutrition.no_target}</p>}
    </section>
  );
}

function Against({ days, figure: { key, measure, target, usual, fine, days: eaten } }: { days: NutritionDay[]; figure: Eaten }) {
  const told = days.flatMap((d, i) => (eaten[d.day] ? [{ i, day: d.day, complete: d.complete, value: eaten[d.day]!.value }] : []));
  const complete = told.filter((p) => p.complete);
  // Today is not over: it would end every curve with a fall.
  const drawn = told.filter((p) => p.complete || p.i < days.length - 1);
  const aim = target ?? usual;
  const [from, to] = aim ? [aim.min, aim.max ?? aim.min] : [0, 0];
  const beyond = (n: number) => {
    const past = !aim ? 0 : n > to ? n - to : n < from ? n - from : 0;
    return Math.abs(past) < SAME * to ? 0 : past;
  };
  const judge = (n: number) => (!beyond(n) || (fine && inside(n, fine)) ? "good" : "bad");
  const beside = (n: number) => (aim ? t.nutrition[target ? "beside" : "beside_usual"](!beyond(n) ? null : `${about(Math.abs(beyond(n)))} ${measure.unit}`, beyond(n) > 0) : null);
  const usually = complete.length ? mean(complete.map((p) => p.value)) : null;
  const burned = key === "calories" ? days.flatMap((d) => (d.burned ? [(d.burned.low + d.burned.high) / 2] : [])) : [];
  return (
    <>
      <Curve
        days={days.map((d) => d.day)}
        told={told}
        drawn={drawn}
        aims={aim && days.map(() => [from, to])}
        judge={fine ? (p) => judge(p.value) : null}
        tone={`tone-${key}`}
        label={`${measureName({ ...measure, key: null })}. ${usually === null ? "" : [`${about(usually)} ${measure.unit} ${t.nutrition.a_day}`, beside(usually)].filter(Boolean).join(", ")}`}
        readout={(near) => {
          const value = near?.value ?? usually;
          const judged = value !== null && (near?.complete ?? true);
          return {
            value: value === null ? "–" : about(value),
            unit: measure.unit,
            note: near ? [shortDay(near.day), !near.complete && t.nutrition.part.toLowerCase()].filter(Boolean).join(", ") : value === null ? t.nutrition.no_average : t.nutrition.a_day,
            said: judged ? beside(value) : null,
            side: judged && fine ? judge(value) : "",
          };
        }}
        legend={(shades) => (
          <>
            {complete.length > 0 && <span><i className="key eaten-line" /> {t.nutrition.eaten}</span>}
            {aim && <span><i className={`key ${from < to ? "band" : "aim"}`} /> {t.nutrition[target ? "target" : "usual"](wanted(aim, measure.unit))}</span>}
            {drawn.some((p) => !p.complete) && <span><i className="key part" /> {t.nutrition.part}</span>}
            {shades.map((side) => <span key={side}><i className={`key ${side}`} /> {t.nutrition.sides[side]}</span>)}
          </>
        )}
      />
      {burned.length > 0 && <p className="note">{t.nutrition.burn(`${about(mean(burned))} ${measure.unit}`)}</p>}
    </>
  );
}
