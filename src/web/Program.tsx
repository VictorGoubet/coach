import { useState } from "react";
import type { Program as Agreed } from "../server/program.ts";
import { addDays } from "../server/time.ts";
import type { Week, WeekItem } from "../server/session.ts";
import { capital, shortDay, shortWeekday, useApi, weekday } from "./client.ts";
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
const dayAt = (n: number) => addDays(MONDAY, n - 1);

/** The usual days, then the words that days do not say. */
export function daysOf({ when, days = [], or_days: others = [] }: Pick<Session, "when" | "days" | "or_days">): string {
  const named = days.length === 7 ? t.program.every_day : others.length ? days.concat(others).map((d) => weekday(dayAt(d))).join(t.program.or) : days.map((d) => weekday(dayAt(d))).join(", ");
  return [capital(named), when].filter(Boolean).join(" · ");
}

/** What was agreed with the coach, and nothing that is only being discussed. */
export function Program() {
  const { data, error } = useApi<Agreed | null>("program");
  return (
    <>
      <header>
        <h1>{t.tabs.program}</h1>
      </header>
      {error && <p className="alert">{error}</p>}
      {data === undefined && !error && <p className="empty">{t.loading}</p>}
      <Sessions />
      {data !== undefined && <Goals />}
      {data === null && <section><h3>{t.program.empty_title}</h3><p>{t.program.empty}</p></section>}
      {data && (
        <>
          <h2 className="group">{t.program.agreed}</h2>
          <section className="hero">
            {(data.from || data.to) && <p className="note">{t.program.span(data.from && shortDay(data.from), data.to && shortDay(data.to))}</p>}
            <h2>{data.title}</h2>
            {data.summary && <Text>{data.summary}</Text>}
            {data.phases && <Phases phases={data.phases} />}
          </section>
          {data.blocks?.map((b, i) => (
            <section key={i}>
              <h3>{b.title}</h3>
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
            </section>
          ))}
          <Changes changes={data.changes} />
          <p className="note">{t.program.to_change}</p>
        </>
      )}
    </>
  );
}

function Phases({ phases }: { phases: Phase[] }) {
  const day = today();
  const current = phases.findLastIndex((p) => p.from !== undefined && p.from <= day && (!p.to || p.to >= day));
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
      {types.length > 1 && (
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
      <p className="note">{t.session.week_note}</p>
    </>
  );
}

const nth = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7 + 1;
const fixed = ({ planned }: WeekItem) => (planned && planned.start === planned.end ? nth(planned.start) : null);
const daysIn = (x: WeekItem) => { const one = fixed(x); return one ? [one] : [...(x.agreed?.days ?? []), ...(x.agreed?.or_days ?? [])]; };
const place = (x: WeekItem) => daysIn(x)[0] ?? 8;

function Row({ item, today, say }: { item: WeekItem; today: string; say: ReturnType<typeof useSaid>["say"] }) {
  const { title, type, agreed, planned, size } = item;
  const days = daysIn(item);
  const done = planned?.state === "confirmed" || planned?.state === "supposed";
  const line = [agreed?.when, agreed?.duration, size > 3 && t.session.size(size), agreed?.times && agreed.times > 1 && t.program.times(agreed.times)].filter(Boolean).join(" · ");
  const state = (agreed?.optional || planned?.silence === "optional") && !done ? t.program.optional : planned && planned.state !== "planned" && planned.state !== "unknown" ? capital(t.states[planned.state]) : "";
  return (
    <div className={done ? "done" : undefined}>
      <a href={planned ? `#planned-${planned.id}` : `#session-${item.number}`}>
        <i className="day" aria-hidden="true">{(days.length && days.length < 4 ? days : [0]).map((d) => <span key={d}>{d ? shortWeekday(dayAt(d)).replace(".", "") : days.length ? `${days.length}×` : "–"}</span>)}</i>
        <span>
          <b>{title}</b>
          <span className="note">{[type && !line.toLowerCase().includes(type.toLowerCase()) && !title.toLowerCase().includes(type.toLowerCase()) && capital(type), line].filter(Boolean).join(" · ") || t.session.any_day}</span>
          {state && <small className="badge">{state}</small>}
        </span>
        {!(planned && planned.start <= today && !planned.told) && <Icon name="next" />}
      </a>
      {planned && <Tick planned={planned} today={today} say={say} />}
    </div>
  );
}

function Changes({ changes }: { changes: Agreed["changes"] }) {
  const [all, setAll] = useState(false);
  if (!changes.length) return null;
  return (
    <>
      <h2 className="group">{t.program.changes}</h2>
      <section className="rows changes">
        {changes.slice(0, all ? undefined : 3).map((c, i) => <div key={i}><p><span className="note">{capital(shortDay(c.at.slice(0, 10)))}</span>{c.why}</p></div>)}
      </section>
      {!all && changes.length > 3 && <button className="wide" onClick={() => setAll(true)}>{t.see_more}</button>}
    </>
  );
}
