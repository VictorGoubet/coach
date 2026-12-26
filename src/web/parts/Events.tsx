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

/** What life brings on the day shown alone. What lasts shows with the weeks of the program. */
export function Going({ events, day }: { events: LifeEvent[]; day: string }) {
  const found = events.filter((e) => !lasts(e) && covers(e, day));
  return found.length > 0 && (
    <ul className="going">
      {found.map((e) => <li key={e.id}><Icon name="life" /><b>{e.title}</b></li>)}
    </ul>
  );
}

/** What life brings that week. */
export function During({ from, today }: { from: string; today: string }) {
  const { data } = useApi<LifeEvent[]>("events");
  const found = data?.filter((e) => covers(e, from, addDays(from, 6))) ?? [];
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
