import { useState } from "react";
import type { Rhythm as Found, Week } from "../../server/progress/planned.ts";
import { amount, capital, shortDay } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Curve } from "./Curve.tsx";

/** Beyond, the names no longer fit on a phone. */
const SPORTS = 3;
const mean = (weeks: Week[], key: "done" | "planned") => Math.round((10 * weeks.reduce((n, w) => n + w[key], 0)) / weeks.length) / 10;

/** The sessions done week after week next to those planned, together or one sport at a time. */
export function Rhythm({ early, lines }: Found) {
  const [chosen, setChosen] = useState<string | null>(null);
  const shown = lines.length > 2 ? lines.slice(0, SPORTS + 1) : lines.slice(0, 1);
  const { type, weeks } = shown.find((x) => x.type === chosen) ?? shown[0]!;
  if (!weeks.length) return <section><p className="note">{t.week.no_curve}</p></section>;
  const points = weeks.map((w, i) => ({ ...w, i, value: w.done, complete: w.over }));
  const over = weeks.filter((w) => w.over);
  const compared = over.filter((w) => w.agreed);
  const usual = compared.length ? { done: mean(compared, "done"), planned: mean(compared, "planned") } : over.length ? { done: mean(over, "done"), planned: null } : null;
  const say = (near: (typeof points)[number] | null) => {
    const week = near ?? (usual ? null : points.at(-1)!);
    const [done, planned] = week ? [week.done, week.agreed ? week.planned : null] : [usual!.done, usual!.planned];
    return {
      value: amount(done),
      note: week ? [week.over ? t.week.of(shortDay(week.start)) : t.week.running, week.supposed > 0 && t.direction.supposed(week.supposed)].filter(Boolean).join(", ") : t.week.average,
      said: planned === null ? null : t.trends.plan_of(planned, amount(planned)),
      side: planned === null || (week && !week.over) ? "" as const : done >= planned ? "good" as const : "bad" as const,
    };
  };
  const first = say(null);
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
        aims={weeks.map((w) => (w.agreed ? [w.planned, w.planned] : null))}
        judge="more"
        fromZero
        label={`${t.program.planned_and_done}. ${[`${first.value} ${first.note}`, first.said].filter(Boolean).join(", ")}`}
        readout={say}
        legend={(shades) => (
          <>
            <span><i className="key eaten-line" /> {t.trends.plan_lines.done}</span>
            {weeks.some((w) => w.agreed) && <span><i className="key aim" /> {t.trends.plan_lines.planned}</span>}
            {weeks.some((w) => !w.over) && <span><i className="key part" /> {t.week.running}</span>}
            {shades.map((x) => <span key={x}><i className={`key ${x}`} /> {t.week.sides[x]}</span>)}
          </>
        )}
      />
      {early && weeks.some((w) => w.agreed) && <p className="note">{t.week.early}</p>}
    </section>
  );
}
