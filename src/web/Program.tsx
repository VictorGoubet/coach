import { useState } from "react";
import type { Program as Agreed } from "../server/program.ts";
import { addDays } from "../server/time.ts";
import { capital, shortDay, useApi, weekday, weekdayDay, weekdayLetter } from "./client.ts";
import { Goals } from "./Goals.tsx";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";
import { Plan } from "./Plan.tsx";
import { Text } from "./Text.tsx";

type Session = NonNullable<Agreed["sessions"]>[number];
type Phase = NonNullable<Agreed["phases"]>[number];

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
/** Any Monday, to name the days of a week without a date. */
const MONDAY = "2024-01-01";
const dayAt = (n: number) => addDays(MONDAY, n - 1);
const WEEK = [1, 2, 3, 4, 5, 6, 7];

function when({ when, days = [], or_days: others = [] }: Session): string {
  if (when) return when;
  if (others.length) return capital(days.concat(others).map((d) => weekday(dayAt(d))).join(t.program.or));
  if (days.length === 7) return t.program.every_day;
  return capital(days.map((d) => (days.length > 2 ? weekdayDay(dayAt(d)).split(/[\s.,]/)[0]! : weekday(dayAt(d)))).join(", "));
}

/** What was agreed with the coach, and nothing that is only being discussed. */
export function Program() {
  const { data, error } = useApi<Agreed | null>("program");
  const groups = Map.groupBy(data?.sessions ?? [], (s) => s.group ?? "");
  return (
    <>
      <header>
        <h1>{t.tabs.program}</h1>
      </header>
      {error && <p className="alert">{error}</p>}
      {data === undefined && !error && <p className="empty">{t.loading}</p>}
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
          {[...groups].map(([name, sessions]) => <Sessions key={name} name={name || t.program.sessions} sessions={sessions} />)}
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

function Sessions({ name, sessions }: { name: string; sessions: Session[] }) {
  const busy = new Set(sessions.flatMap((s) => s.days ?? []));
  const possible = new Set(sessions.flatMap((s) => s.or_days ?? []));
  const first = (s: Session) => Math.min(...(s.days ?? s.or_days ?? [8]));
  return (
    <>
      <h2 className="group">{name}</h2>
      <section className="documents sessions">
        {busy.size + possible.size > 0 && (
          <p className="busy" aria-hidden="true">{WEEK.map((d) => <span key={d} className={busy.has(d) ? "on" : possible.has(d) ? "maybe" : undefined}>{weekdayLetter(dayAt(d))}</span>)}</p>
        )}
        {sessions.toSorted((a, b) => first(a) - first(b)).map((s, i) => {
          const line = [s.optional && t.program.optional, when(s), s.times && t.program.times(s.times), s.duration].filter(Boolean).join(" · ");
          const head = <span>{line && <span className="note">{line}</span>}<b>{s.title}</b></span>;
          return s.aim || s.content || s.exercises?.length ? (
            <details key={i}>
              <summary>{head}<Icon name="next" /></summary>
              <Plan content={s.content} exercises={s.exercises} />
              {s.aim && <p className="aim"><b>{t.program.why}</b> {s.aim}</p>}
            </details>
          ) : <div key={i} className="line">{head}</div>;
        })}
      </section>
    </>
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
