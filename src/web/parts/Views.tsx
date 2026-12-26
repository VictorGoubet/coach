import { takesPlace } from "../../server/training/days.ts";
import type { ResolvedView, ShownView } from "../../server/page/views.ts";
import { addDays, weekStart } from "../../server/time.ts";
import { amount, weekdayDay, weekdayLetter } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Dot, Legend } from "../ui/State.tsx";
import { Text } from "../ui/Text.tsx";
import { Basis, Chart } from "./Chart.tsx";
import { EntryRow } from "./EntryRow.tsx";

/** What the coach chose to show. */
export function Views({ views }: { views: ShownView[] }) {
  return (
    <div className="views">
      {views.map((v, i) => {
        // Figures go two by two. One left alone takes the whole width.
        let before = 0;
        while (views[i - before - 1]?.type === "number") before++;
        const small = v.type === "number" && (before % 2 === 1 || views[i + 1]?.type === "number");
        return (
          <section key={v.id} className={small ? "small" : undefined}>
            <h3>{v.title}</h3>
            <ViewBody view={v} />
          </section>
        );
      })}
    </div>
  );
}

function ViewBody({ view }: { view: ResolvedView }) {
  switch (view.type) {
    case "line":
    case "bars":
      return <>{view.regrouped && <p className="note">{t.trends.by[view.by]}</p>}<Chart key={view.by + view.stats.from} type={view.type} by={view.by} stats={view.stats} /></>;
    case "number": {
      const { value, unit, supposed } = view.stats;
      const change = value !== null && view.previous !== null ? value - view.previous : null;
      return (
        <>
          <p className="figure">{value === null ? "–" : amount(value)} <small>{unit}</small></p>
          <p className="note">
            {view.days >= 3650 ? t.trends.since_start : t.last_days(view.days)}
            {(supposed ?? 0) > 0 && `, ${t.of_which_supposed(`${amount(supposed!)} ${unit}`.trimEnd())}`}
            {change !== null && `, ${change === 0 ? t.same_as_before : t.versus_before(`${change > 0 ? "+" : "−"}${amount(Math.abs(change))}`)}`}
          </p>
          <Basis stats={view.stats} />
        </>
      );
    }
    case "calendar": {
      const weeks: string[] = [];
      for (let d = weekStart(view.from); d <= view.to; d = addDays(d, 7)) weeks.push(d);
      const visible = view.planned.filter(takesPlace);
      return (
        <>
          <div className="days">
            {Array.from({ length: 7 }, (_, i) => <span key={i}>{weekdayLetter(addDays(weeks[0]!, i))}</span>)}
            {weeks.flatMap((monday) =>
              Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((day) => (
                <div key={day} title={weekdayDay(day)}>
                  {visible.filter((p) => p.end === day).map((p) => <Dot key={p.id} state={p.state} />)}
                  {!visible.some((p) => p.end === day) && (view.active.includes(day) ? <Dot state="confirmed" /> : <i />)}
                </div>
              )),
            )}
          </div>
          <Legend planned={visible} />
        </>
      );
    }
    case "list":
      return (
        <>
          {view.items.length > 0 && <ul className="plain">{view.items.map((item, i) => <li key={i}>{item}</li>)}</ul>}
          {view.entries.length > 0 && <div className="entries">{view.entries.map((e) => <EntryRow key={e.id} entry={e} dated />)}</div>}
          {!view.items.length && !view.entries.length && <p className="note">{t.nothing_yet}</p>}
        </>
      );
    case "text":
      return <Text>{view.body}</Text>;
    case "error":
      return <p className="note">{t.view_broken}</p>;
  }
}
