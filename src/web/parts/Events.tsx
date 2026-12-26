import type { About, LifeEvent, Trait } from "../../server/data/model.ts";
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

/** What to keep in mind that week, on the side it is about: what life brings, then what is always true. */
export function Notes({ of, from, today }: { of: Exclude<About, "both">; from: string; today: string }) {
  const { data: events } = useApi<LifeEvent[]>("events");
  const { data: traits } = useApi<Trait[]>("traits");
  const ours = (x: { about: About | null }) => x.about === of || x.about === "both";
  const during = events?.filter((e) => ours(e) && covers(e, from, addDays(from, 6))) ?? [];
  const always = traits?.filter(ours) ?? [];
  if (!during.length && !always.length) return null;
  return (
    <>
      <h2 className="group">{t.events.title}</h2>
      <section className="rows">
        {during.map((e) => (
          <div key={e.id}>
            <p>
              <b>{e.title}</b>
              {e.pain && <span className="pain">{capital(painOf(e)!)}</span>}
              <span className="note">{capital([e.end === e.start ? shortDay(e.start) : t.program.span(shortDay(e.start), e.end && shortDay(e.end)), e.start > today && when(e, today), of === "sport" && t.events.effects[e.effect]].filter(Boolean).join(" · "))}</span>
            </p>
          </div>
        ))}
        {always.map((x) => <div key={`trait ${x.id}`}><p><b>{capital(x.name)}</b><span className="note">{capital(x.value)}</span></p></div>)}
      </section>
    </>
  );
}
