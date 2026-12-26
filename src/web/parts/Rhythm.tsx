import { useState } from "react";
import type { Kept, Rhythm as Found } from "../../server/progress/planned.ts";
import { amount, capital, shortDay } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Curve } from "./Curve.tsx";

/** Beyond, the names no longer fit on a phone. */
const SPORTS = 3;
const mean = (weeks: Kept[], key: "done" | "planned") => Math.round((10 * weeks.reduce((n, w) => n + w[key], 0)) / weeks.length) / 10;
const side = (w: Pick<Kept, "done" | "planned">) => (w.done >= w.planned ? "good" : "bad");

/** The sessions done week after week next to those planned, together or one sport at a time. */
export function Rhythm({ lines }: Found) {
  const [chosen, setChosen] = useState<string | null>(null);
  const shown = lines.length > 2 ? lines.slice(0, SPORTS + 1) : lines.slice(0, 1);
  const { type, weeks } = shown.find((x) => x.type === chosen) ?? shown[0]!;
  if (weeks.length < 2) return <section><p className="note">{t.week.too_early}</p></section>;
  const points = weeks.map((w, i) => ({ ...w, i, value: w.done, complete: true }));
  const usual = { done: mean(weeks, "done"), planned: mean(weeks, "planned") };
  return (
    <section>
      {shown.length > 1 && (
        <div className="segments intake-tabs">
          {shown.map((x) => <button key={x.type ?? ""} aria-pressed={x.type === type} onClick={() => setChosen(x.type)}>{x.type ? capital(x.type) : t.all}</button>)}
        </div>
      )}
      <Curve
        key={type}
        days={weeks.map((w) => w.start)}
        told={points}
        drawn={points}
        aims={weeks.map((w) => [w.planned, w.planned])}
        judge="more"
        fromZero
        label={`${t.program.planned_and_done}. ${amount(usual.done)} ${t.week.average}, ${t.trends.plan_of(usual.planned, amount(usual.planned))}`}
        readout={(near) => {
          const { done, planned } = near ?? usual;
          return {
            value: amount(done),
            note: near ? [t.week.of(shortDay(near.start)), near.supposed > 0 && t.direction.supposed(near.supposed)].filter(Boolean).join(", ") : t.week.average,
            said: t.trends.plan_of(planned, amount(planned)),
            side: side({ done, planned }),
          };
        }}
        legend={(shades) => (
          <>
            <span><i className="key eaten-line" /> {t.trends.plan_lines.done}</span>
            <span><i className="key aim" /> {t.trends.plan_lines.planned}</span>
            {shades.map((x) => <span key={x}><i className={`key ${x}`} /> {t.week.sides[x]}</span>)}
          </>
        )}
      />
    </section>
  );
}
