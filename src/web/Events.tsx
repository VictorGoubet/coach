import type { LifeEvent } from "../server/store.ts";
import { diffDays } from "../server/time.ts";
import { capital, shortDay, useApi } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";

export const covers = (e: Pick<LifeEvent, "start" | "end">, from: string, to = from) => e.start <= to && (e.end ?? "9999") >= from;

const when = (e: LifeEvent, today: string): string =>
  e.start > today ? t.events.within(diffDays(today, e.start)) : e.end === null || e.end === e.start ? "" : t.program.span(undefined, shortDay(e.end));

/** What life brings on the day shown, and what it changes. */
export function Going({ events, day }: { events: LifeEvent[]; day: string }) {
  const found = events.filter((e) => covers(e, day));
  return found.length > 0 && (
    <section className="life">
      {found.map((e) => (
        <p key={e.id}><Icon name="life" /><span><b>{e.title}</b><span className="note">{capital([when(e, day), t.events.effects[e.effect]].filter(Boolean).join(" · "))}</span></span></p>
      ))}
    </section>
  );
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
              <span className="note">{capital([e.end === e.start ? shortDay(e.start) : t.program.span(shortDay(e.start), e.end && shortDay(e.end)), e.start > today && when(e, today), t.events.effects[e.effect]].filter(Boolean).join(" · "))}</span>
            </p>
          </div>
        ))}
      </section>
    </>
  );
}
