import type { LifeEvent } from "../../server/data/model.ts";
import { addDays, diffDays } from "../../server/time.ts";
import { amount, capital, shortDay, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Icon } from "../ui/Icon.tsx";

export const covers = (e: Pick<LifeEvent, "start" | "end">, from: string, to = from) => e.start <= to && (e.end ?? "9999") >= from;

const when = (e: LifeEvent, today: string): string =>
  e.start > today ? t.events.within(diffDays(today, e.start)) : e.end === null || e.end === e.start ? "" : t.program.span(undefined, shortDay(e.end));

/** Where it hurts, how much, and how much at first. */
const painOf = ({ pain }: LifeEvent) => {
  if (!pain) return null;
  const [first, last] = [pain.levels[0], pain.levels.at(-1)];
  return [`${pain.place}${pain.side ? ` ${t.pain.sides[pain.side]}` : ""}`, last && t.pain.level(amount(last.level)), first && first !== last && t.pain.from(amount(first.level))].filter(Boolean).join(", ");
};

const lasts = (e: LifeEvent) => e.end !== e.start;

/** What life brings on the day shown alone. What lasts is drawn on the week. */
export function Going({ events, day }: { events: LifeEvent[]; day: string }) {
  const found = events.filter((e) => !lasts(e) && covers(e, day));
  return found.length > 0 && (
    <ul className="going">
      {found.map((e) => <li key={e.id}><Icon name="life" /><b>{e.title}</b></li>)}
    </ul>
  );
}

/** What lasts, drawn on the days of the week it covers: a trip, an injury until it is over. */
export function Span({ events, from }: { events: LifeEvent[]; from: string }) {
  const to = addDays(from, 6);
  return events.filter((e) => lasts(e) && covers(e, from, to)).map((e) => {
    const [first, last] = [Math.max(1, diffDays(from, e.start) + 1), e.end && e.end < to ? diffDays(from, e.end) + 1 : 7];
    const inside = last - first > 1;
    const name = `${e.title}, ${t.program.span(shortDay(e.start), e.end && shortDay(e.end))}`;
    return (
      <p key={e.id} className="span" aria-label={name} title={name}>
        <span className={[e.start < from && "before", (e.end ?? "9999") > to && "after"].filter(Boolean).join(" ")} style={{ gridColumn: `${first} / ${last + 1}` }}>{inside && e.title}</span>
        {!inside && <small style={{ gridColumn: first > 3 ? `1 / ${first}` : `${last + 1} / 8`, textAlign: first > 3 ? "right" : "left" }}>{e.title}</small>}
      </p>
    );
  });
}

/** The next one, on the day the person looks at the page. */
export function Next({ events, today }: { events: LifeEvent[]; today: string }) {
  const next = events.find((e) => e.start > today);
  return next && <div><p><span className="note">{capital(when(next, today))}</span><b>{next.title}</b></p></div>;
}

/** What is going on and what is coming, however far. */
export function Coming({ today }: { today: string }) {
  const { data } = useApi<LifeEvent[]>("events");
  const found = data?.filter((e) => (e.end ?? "9999") >= today && !(e.feeling && e.start <= today)) ?? [];
  if (!found.length) return null;
  return (
    <>
      <h2 className="group">{t.events.title}</h2>
      <section className="rows">
        {found.map((e) => (
          <div key={e.id}>
            <p>
              <b>{e.title}</b>
              {e.pain && <span className="pain">{capital(painOf(e)!)}</span>}
              <span className="note">{capital([e.end === e.start ? shortDay(e.start) : t.program.span(shortDay(e.start), e.end && shortDay(e.end)), e.start > today && when(e, today), t.events.effects[e.effect]].filter(Boolean).join(" · "))}</span>
            </p>
          </div>
        ))}
      </section>
    </>
  );
}
