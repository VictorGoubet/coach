import { takesPlace } from "../../server/training/days.ts";
import type { ResolvedView, ShownView } from "../../server/page/views.ts";
import { addDays, weekStart } from "../../server/time.ts";
import { weekdayDay, weekdayLetter } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Dot, Legend } from "../ui/State.tsx";
import { Text } from "../ui/Text.tsx";
import { EntryRow } from "./EntryRow.tsx";

/** What the coach chose to show. */
export function Views({ views }: { views: ShownView[] }) {
  return (
    <div className="views">
      {views.map((v) => (
        <section key={v.id}>
          <h3>{v.title}</h3>
          <ViewBody view={v} />
        </section>
      ))}
    </div>
  );
}

function ViewBody({ view }: { view: ResolvedView }) {
  switch (view.type) {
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
  }
}
