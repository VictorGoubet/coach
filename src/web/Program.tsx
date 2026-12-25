import { type ReactNode, useState } from "react";
import type { Program as Agreed } from "../server/program.ts";
import { addDays } from "../server/time.ts";
import type { Week, WeekItem } from "../server/session.ts";
import { capital, shortDay, shortWeekday, useApi, weekday } from "./client.ts";
import { Coming } from "./Events.tsx";
import { Goals } from "./Goals.tsx";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";
import { Tick, useSaid } from "./Session.tsx";
import { Text } from "./Text.tsx";

type Session = NonNullable<Agreed["sessions"]>[number];
type Phase = NonNullable<Agreed["phases"]>[number];

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
/** Any Monday, to name the days of a week without a date. */
const MONDAY = "2024-01-01";
/** Past this many sessions in a week, choosing a sport helps. */
const MANY = 8;
const dayAt = (n: number) => addDays(MONDAY, n - 1);

/** The usual days, then the words that days do not say. */
export function daysOf({ when, days = [], or_days: others = [] }: Pick<Session, "when" | "days" | "or_days">): string {
  const named = days.length === 7 ? t.program.every_day : others.length ? days.concat(others).map((d) => weekday(dayAt(d))).join(t.program.or) : days.map((d) => weekday(dayAt(d))).join(", ");
  return [capital(named), when].filter(Boolean).join(" · ");
}

/** The week first, then where it leads. How it was built stays one tap away. */
export function Program() {
  const { data, error } = useApi<Agreed | null>("program");
  const phase = data?.phases?.[currentPhase(data.phases)];
  return (
    <>
      <header>
        <h1>{t.tabs.program}</h1>
        {phase && <p>{[phase.title, phase.to && t.program.span(undefined, shortDay(phase.to))].filter(Boolean).join(" · ")}</p>}
      </header>
      {error && <p className="alert">{error}</p>}
      {data === undefined && !error && <p className="empty">{t.loading}</p>}
      <Sessions />
      {data !== undefined && <Goals />}
      <Coming today={today()} />
      {data === null && <section><h3>{t.program.empty_title}</h3><p>{t.program.empty}</p></section>}
      {data && (
        <>
          <h2 className="group">{t.program.details}</h2>
          <section className="documents">
            <Fold title={t.program.agreed} note={data.title}>
              {data.summary && <Text>{data.summary}</Text>}
              {data.phases && <Phases phases={data.phases} />}
              {(data.from || data.to) && <p className="note">{t.program.span(data.from && shortDay(data.from), data.to && shortDay(data.to))}</p>}
            </Fold>
            {data.blocks?.map((b, i) => (
              <Fold key={i} title={b.title}>
                {b.type === "text" && <Text>{b.body}</Text>}
                {b.type === "list" && <ul className="plain">{b.items.map((x, n) => <li key={n}>{x}</li>)}</ul>}
                {b.type === "table" && (
                  <div className="scroll">
                    <table>
                      <thead><tr>{b.columns.map((c, n) => <th key={n}>{c}</th>)}</tr></thead>
                      <tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{c}</td>)}</tr>)}</tbody>
                    </table>
                  </div>
                )}
              </Fold>
            ))}
            {data.changes.length > 0 && (
              <Fold title={t.program.changes} note={capital(shortDay(data.changes[0]!.at.slice(0, 10)))}>
                <ul className="plain changes">{data.changes.map((c, i) => <li key={i}><span className="note">{capital(shortDay(c.at.slice(0, 10)))}</span>{c.why}</li>)}</ul>
              </Fold>
            )}
          </section>
          <p className="note">{t.program.to_change}</p>
        </>
      )}
    </>
  );
}

function Fold({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  return (
    <details>
      <summary><span><b>{title}</b>{note && <span className="note">{note}</span>}</span><Icon name="next" /></summary>
      {children}
    </details>
  );
}

const currentPhase = (phases: Phase[]) => phases.findLastIndex((p) => p.from !== undefined && p.from <= today() && (!p.to || p.to >= today()));

function Phases({ phases }: { phases: Phase[] }) {
  const day = today();
  const current = currentPhase(phases);
  const [chosen, setChosen] = useState<number | null>(null);
  const shown = chosen ?? (current < 0 ? 0 : current);
  const { title, from, to, text } = phases[shown]!;
  return (
    <div className="phases">
      <ol>
        {phases.map((p, i) => (
          <li key={i}><button aria-pressed={i === shown} aria-label={p.title} className={i === current ? "now" : p.to && p.to < day ? "past" : undefined} onClick={() => setChosen(i)} /></li>
        ))}
      </ol>
      <p><b>{title}</b> <span className="note">{[shown === current && t.program.now, (from || to) && t.program.span(from && shortDay(from), to && shortDay(to))].filter(Boolean).join(" · ")}</span></p>
      {text && <Text>{text}</Text>}
    </div>
  );
}

/** What there is to do this week, whatever the day. */
function Sessions() {
  const { data, reload } = useApi<Week>("week");
  const { say, error } = useSaid(reload);
  const [chosen, setChosen] = useState("");
  if (!data?.items.length) return null;
  const types = [...Map.groupBy(data.items.filter((x) => x.type), (x) => x.type.toLowerCase())];
  const items = data.items.filter((x) => !chosen || x.type.toLowerCase() === chosen).toSorted((a, b) => place(a) - place(b));
  const groups = [...Map.groupBy(items, (x) => x.agreed?.group ?? "")];
  return (
    <>
      <h2 className="group">{t.session.week}</h2>
      {types.length > 1 && data.items.length > MANY && (
        <div className="chips">
          {[["", data.items] as const, ...types].map(([type, found]) => <button key={type} aria-pressed={chosen === type} onClick={() => setChosen(type)}>{type ? capital(found[0]!.type) : t.session.all} <small>{found.length}</small></button>)}
        </div>
      )}
      {error && <p className="alert">{error}</p>}
      {groups.map(([name, found]) => (
        <section key={name} className="sessions">
          {name && <h3>{name}</h3>}
          {found.map((x) => <Row key={`${x.number} ${x.planned?.id}`} item={x} today={data.today} say={say} />)}
        </section>
      ))}
    </>
  );
}

const nth = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7 + 1;
const fixed = ({ planned }: WeekItem) => (planned && planned.start === planned.end ? nth(planned.start) : null);
const daysIn = (x: WeekItem) => { const one = fixed(x); return one ? [one] : [...(x.agreed?.days ?? []), ...(x.agreed?.or_days ?? [])]; };
const place = (x: WeekItem) => daysIn(x)[0] ?? 8;

/** A title often names its sport already, in full or not. */
const says = (title: string, type: string) => title.toLowerCase().includes(type.toLowerCase().slice(0, 4));

function Row({ item, today, say }: { item: WeekItem; today: string; say: ReturnType<typeof useSaid>["say"] }) {
  const { title, type, agreed, planned, size } = item;
  const days = daysIn(item);
  const done = planned?.state === "confirmed" || planned?.state === "supposed";
  const optional = agreed?.optional || planned?.silence === "optional";
  const line = [!optional && !done && agreed?.when, agreed?.duration, size > 3 && t.session.size(size), agreed?.times && agreed.times > 1 && t.program.times(agreed.times)].filter(Boolean).join(" · ");
  const state = optional && !done ? t.program.optional : planned && !["planned", "unknown", "confirmed"].includes(planned.state) ? capital(t.states[planned.state]) : "";
  return (
    <div className={done ? "done" : undefined}>
      <a href={planned ? `#planned-${planned.id}` : `#session-${item.number}`}>
        <i className="day" aria-hidden="true">{(days.length && days.length < 4 ? days : [0]).map((d) => <span key={d}>{d ? shortWeekday(dayAt(d)).replace(".", "") : days.length ? `${days.length}×` : "–"}</span>)}</i>
        <span>
          <b>{title}</b>
          <span className="note">{[state, !says(title, type) && capital(type), line].filter(Boolean).join(" · ") || t.session.any_day}</span>
        </span>
        {!(planned && planned.start <= today && !planned.told) && <Icon name="next" />}
      </a>
      {planned && <Tick planned={planned} today={today} say={say} />}
    </div>
  );
}
