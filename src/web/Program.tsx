import { type ReactNode, useState } from "react";
import { addDays } from "../server/time.ts";
import type { Week, WeekItem } from "../server/session.ts";
import { capital, shortDay, shortWeekday, useApi, weekday } from "./client.ts";
import { Coming } from "./Events.tsx";
import { Goals } from "./Goals.tsx";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";
import { Tick, useSaid } from "./Session.tsx";
import { Text } from "./Text.tsx";
import type { Program as Agreed } from "../server/program.ts";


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

const SCREENS = ["program", "next", "agreed"] as const;

/** This week as it really goes, the next one, then what they come from. */
export function Program({ shown }: { shown: (typeof SCREENS)[number] }) {
  return (
    <>
      <header><h1>{t.tabs.program}</h1></header>
      <div className="segments" role="group">
        {SCREENS.map((name) => <a key={name} href={`#${name}`} aria-current={name === shown}>{t.week[name]}</a>)}
      </div>
      {shown === "agreed" ? <Base /> : <Sessions key={shown} next={shown === "next"} />}
    </>
  );
}

/** What is meant for every week. How it was built stays one tap away. */
function Base() {
  const { data, error } = useApi<Agreed | null>("program");
  const phase = data?.phases?.[currentPhase(data.phases)];
  const groups = [...Map.groupBy((data?.sessions ?? []).map((agreed, i) => ({ agreed, number: i + 1 })), (x) => x.agreed.group ?? "")];
  return (
    <>
      {error && <p className="alert">{error}</p>}
      {data === undefined && !error && <p className="empty">{t.loading}</p>}
      {data && <p className="lead">{[t.week.base, phase && [phase.title, phase.to && t.program.span(undefined, shortDay(phase.to))].filter(Boolean).join(", ")].filter(Boolean).join(" ")}</p>}
      {groups.map(([name, found]) => (
        <section key={name} className="sessions">
          {name && <h3>{name}</h3>}
          {found.map(({ agreed, number }) => (
            <div key={number}>
              <a href={`#session-${number}`}>
                <DayMark days={[...(agreed.days ?? []), ...(agreed.or_days ?? [])]} />
                <span><b>{agreed.title}</b><span className="note">{about(agreed, agreed.exercises?.length ?? 0) || t.session.any_day}</span></span>
                <Icon name="next" />
              </a>
            </div>
          ))}
        </section>
      ))}
      {data !== undefined && <Goals />}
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

/** Everything there is to do that week, whatever the day, and what is not as usual. */
function Sessions({ next }: { next: boolean }) {
  const { data, error: failed, reload } = useApi<Week>(next ? "week?next=1" : "week");
  const { say, error } = useSaid(reload);
  const [chosen, setChosen] = useState("");
  if (!data) return <p className="empty">{failed ?? t.loading}</p>;
  const types = [...Map.groupBy(data.items.filter((x) => x.type), (x) => x.type.toLowerCase())];
  const items = data.items.filter((x) => !chosen || x.type.toLowerCase() === chosen).toSorted((a, b) => place(a) - place(b));
  const groups = [...Map.groupBy(items, (x) => x.agreed?.group ?? "")];
  const changed = data.items.filter((x) => change(x)).length;
  return (
    <>
      <p className="lead">{[t.range(shortDay(data.from), shortDay(addDays(data.from, 6))), data.program && t.week.changed(changed)].filter(Boolean).join(" · ")}</p>
      {types.length > 1 && data.items.length > MANY && (
        <div className="chips">
          {[["", data.items] as const, ...types].map(([type, found]) => <button key={type} aria-pressed={chosen === type} onClick={() => setChosen(type)}>{type ? capital(found[0]!.type) : t.session.all} <small>{found.length}</small></button>)}
        </div>
      )}
      {(error || failed) && <p className="alert">{error || failed}</p>}
      {!items.length && <section><p className="note">{t.nothing_planned}</p></section>}
      {groups.map(([name, found]) => (
        <section key={name} className="sessions">
          {name && <h3>{name}</h3>}
          {found.map((x) => <Row key={`${x.number} ${x.id} ${x.start}`} item={x} today={data.today} say={say} />)}
        </section>
      ))}
      <Coming today={data.today} />
    </>
  );
}

export const dayNumber = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7 + 1;
export const daysIn = (x: WeekItem) => (x.start === x.end ? [dayNumber(x.start)] : [...(x.agreed?.days ?? []), ...(x.agreed?.or_days ?? [])]);
export const place = (x: WeekItem) => daysIn(x)[0] ?? 8;
export const linkTo = (x: WeekItem) => (x.id === null ? `#session-${x.number}` : `#planned-${x.id}`);

/** What makes it differ from the program, in a few words. */
export const change = (x: WeekItem): string | false =>
  x.state === "cancelled" || x.state === "paused" ? capital(t.states[x.state]) : x.usual ? t.week.instead(weekday(x.usual)) : x.adapted && x.state === "planned" && t.week.adapted;

/** A title often names its sport already, in full or not. */
const says = (title: string, type: string) => title.toLowerCase().includes(type.toLowerCase().slice(0, 4));
const about = (s: Pick<Session, "title" | "type" | "optional" | "when" | "duration" | "times">, size: number) =>
  [s.optional && t.program.optional, s.type && !says(s.title, s.type) && capital(s.type), !s.optional && s.when, s.duration, size > 3 && t.session.size(size), s.times && s.times > 1 && t.program.times(s.times)].filter(Boolean).join(" · ");

export function DayMark({ days }: { days: number[] }) {
  return <i className="day" aria-hidden="true">{(days.length && days.length < 4 ? days : [0]).map((d) => <span key={d}>{d ? shortWeekday(dayAt(d)).replace(".", "") : days.length ? `${days.length}×` : "–"}</span>)}</i>;
}

function Row({ item, today, say }: { item: WeekItem; today: string; say: ReturnType<typeof useSaid>["say"] }) {
  const { title, type, agreed, state } = item;
  const done = state === "confirmed" || state === "supposed";
  const optional = !done && item.silence === "optional";
  const said = change(item) || (state === "supposed" || state === "not_done" ? capital(t.states[state]) : "");
  const off = state === "cancelled" || state === "paused";
  const tick = item.start <= today && !item.told && !off && !(item.id === null && state === "unknown");
  return (
    <div className={done ? "done" : off ? "off" : undefined}>
      <a href={linkTo(item)}>
        <DayMark days={daysIn(item)} />
        <span>
          <b>{title}</b>
          {(said || item.why) && <span className={change(item) || item.why ? "changed" : "note"}>{[said, item.why].filter(Boolean).join(" · ")}</span>}
          {!off && <span className="note">{about({ ...agreed, title, type, optional, duration: item.duration ?? undefined, when: done ? undefined : agreed?.when }, item.exercises.length) || (!said && t.session.any_day)}</span>}
        </span>
        {!tick && <Icon name="next" />}
      </a>
      {tick && <Tick planned={item} today={today} say={say} />}
    </div>
  );
}
