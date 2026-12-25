import { useRef, useState } from "react";
import type { Block, Step, Time } from "../server/cards.ts";
import type { SessionPage, WeekItem } from "../server/session.ts";
import type { Planned } from "../server/store.ts";
import { api, amount, capital, dayMonth, shortDay, useApi, weekday } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";
import { Content, dose, restTime } from "./Plan.tsx";
import { daysOf } from "./Program.tsx";
import { Text } from "./Text.tsx";

type Item = Planned | WeekItem;
type Said = "confirmed" | "not_done" | null;

/** A tick is for what could have taken place, and that no entry already tells. */
export const tickable = (p: Item, today: string) => p.start <= today && !p.told && p.silence !== "unknown" && p.state !== "cancelled";

/** Says how a session went, and takes it back. */
export function useSaid(reload: () => void) {
  const moved = useRef(new Map<number, { start: string; end: string }>());
  const [error, setError] = useState("");
  const say = async (p: Item, today: string, said: Said) => {
    // Free within the week: ticked, it takes the day it was done.
    const free = p.start !== p.end && said === "confirmed";
    const { start, end } = p;
    const days = free ? (end < today ? { start: end, end } : { start: today, end: today }) : said === null && p.id !== null ? moved.current.get(p.id) : undefined;
    // Straight from the program: it takes its place in the calendar now.
    const item = p.id === null ? { title: p.title, type: p.type || p.title, silence: p.silence, start, end, said, ...days } : { id: p.id, said, ...(p.state === "cancelled" ? { why: null } : {}), ...days };
    try {
      const saved = await api<{ planned: number[] }>("save", { method: "POST", body: { planned: [item] } });
      if (free) moved.current.set(saved.planned[0]!, { start, end });
      setError("");
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return { say, error };
}

export function Tick({ planned, today, say }: { planned: Item; today: string; say: ReturnType<typeof useSaid>["say"] }) {
  const done = planned.state === "confirmed" || planned.state === "supposed";
  if (!tickable(planned, today)) return null;
  return (
    <button className={`tick ${planned.state}`} aria-pressed={done} aria-label={(done ? t.session.untick : t.session.tick)(planned.title)} onClick={() => say(planned, today, planned.state === "confirmed" ? null : "confirmed")}>
      <Icon name="check" />
    </button>
  );
}

export function SayActions({ planned, today, say }: { planned: Item; today: string; say: ReturnType<typeof useSaid>["say"] }) {
  if (!tickable(planned, today)) return null;
  const answer = (said: "confirmed" | "not_done") => (
    <button aria-pressed={planned.state === said} onClick={() => say(planned, today, planned.state === said ? null : said)}>{planned.state === said && <Icon name="check" />}{said === "confirmed" ? t.session.done : t.session.not_done}</button>
  );
  return <div className="actions say">{answer("confirmed")}{answer("not_done")}</div>;
}

/** What the session depends on. The coach says which one it is, with them. */
export function Choices({ planned: { choices, chosen } }: { planned: Item }) {
  if (!choices.length) return null;
  return (
    <ol className="choices">
      {choices.map((c, i) => <li key={i} className={chosen === null ? "" : chosen === i + 1 ? "picked" : "other"}><span className="note">{t.session.if(c.if)}</span><b>{c.title}</b>{(c.duration || c.aim) && <span className="note">{[c.duration, c.aim].filter(Boolean).join(" · ")}</span>}</li>)}
    </ol>
  );
}

/** The screen it was opened from. */
export type Back = "today" | "program" | "next" | "agreed";

export function Session({ from, id, back }: { from: "program" | "planned"; id: string; back: Back }) {
  const { data, error, reload } = useApi<SessionPage>(`session/${from}/${id}`);
  const { say, error: refused } = useSaid(reload);
  const head = data?.agreed;
  const day = data?.planned ? (data.planned.start === data.planned.end ? capital(dayMonth(data.planned.start)) : t.any_time_until(weekday(data.planned.end))) : head && daysOf(head);
  let n = 0;
  return (
    <>
      <a className="back" href={`#${back}`}><Icon name="back" />{back === "today" ? t.tabs.today : t.tabs.program}</a>
      {(error ?? refused) && <p className="alert">{error ?? refused}</p>}
      {!data && !error && <p className="empty">{t.loading}</p>}
      {data && (
        <>
          <header>
            <p>{[capital(data.type), day && capital(day), data.planned?.time].filter(Boolean).join(" · ")}</p>
            <h1>{data.title}</h1>
          </header>
          <p className="facts">{[data.duration, data.blocks.some((b) => b.steps.some((s) => s.options.some((o) => o.picture))) && t.session.size(data.blocks.reduce((sum, b) => sum + b.steps.length, 0)), (head?.optional || data.planned?.silence === "optional") && t.program.optional].filter(Boolean).map((x) => <span key={String(x)}>{x}</span>)}</p>
          {data.aim && <p className="lead">{data.aim}</p>}
          {data.planned?.why && <p className="lead why">{[data.planned.state === "cancelled" && capital(t.states.cancelled), data.planned.why].filter(Boolean).join(" · ")}</p>}
          {data.planned?.state === "cancelled" && data.planned.end >= data.today && <div className="actions"><button onClick={() => say(data.planned!, data.today, null)}>{t.day.restore}</button></div>}
          {data.planned && <SayActions planned={data.planned} today={data.today} say={say} />}
          {data.planned && data.planned.choices.length > 0 && <section><Choices planned={data.planned} /></section>}
          {data.content && <section className="content"><Content content={data.content} /></section>}
          {data.blocks.map((b, i) => <BlockCard key={i} block={b} number={() => ++n} />)}
          {!data.content && !data.blocks.length && !data.planned?.choices.length && <section><p className="note">{t.session.empty}</p></section>}
          <p className="note">{t.session.to_change}</p>
        </>
      )}
    </>
  );
}

function BlockCard({ block: { circuit, steps }, number }: { block: Block; number: () => number }) {
  const rest = steps.at(-1)?.options[0]?.rest;
  return (
    <section className={steps.length > 1 ? "exercises circuit" : "exercises"}>
      {steps.length > 1 && <h3>{t.session.together}<small>{[circuit, rest !== undefined && t.session.rest(restTime(rest))].filter(Boolean).join(" · ")}</small></h3>}
      {steps.map(({ pick, options }, i) => {
        const n = number();
        return (
          <div key={i} className="choice">
            {pick && <p className="note">{t.session.pick(pick, options.length)}</p>}
            {options.map((o, k) => <StepRow key={k} step={o} number={k ? null : n} other={k > 0 && !pick} quiet={steps.length > 1} />)}
          </div>
        );
      })}
    </section>
  );
}

function StepRow({ step: s, number, other, quiet }: { step: Step; number: number | null; other: boolean; quiet: boolean }) {
  const line = [s.gear && capital(s.gear), s.rest !== undefined && !quiet && t.session.rest(restTime(s.rest))].filter(Boolean).join(" · ");
  return (
    <details>
      <summary>
        {s.picture ? <img src={`/api/pictures/${s.picture}/0`} alt="" loading="lazy" /> : <i className="number">{number ?? capital(s.name).slice(0, 1)}</i>}
        <span>
          <b>{other && <em>{t.session.or} </em>}{other ? s.name : capital(s.name)}</b>
          <strong>{dose(s) || (s.usual !== null && did({ sets: null, reps: null, load: s.usual }))}</strong>
          {line && <small>{line}</small>}
        </span>
        <Icon name="next" />
      </summary>
      {s.picture && <div className="movement" role="img" aria-label={t.session.movement(s.name)}>{[0, 1].map((f) => <img key={f} src={`/api/pictures/${s.picture}/${f}`} alt="" loading="lazy" />)}</div>}
      {s.muscles.length > 0 && <p className="facts">{s.muscles.map((m) => <span key={m}>{capital(m)}</span>)}</p>}
      {s.note && <Text>{s.note}</Text>}
      {s.last ? (
        <dl>
          {([[t.session.last, s.last], [t.session.record, s.record]] as [string, Time | null][]).map(([label, time]) => time && (
            <div key={label}><dt>{label}<small>{[capital(shortDay(time.day)), time.guessed && t.session.by_watch].filter(Boolean).join(", ")}</small></dt><dd>{did(time)}</dd></div>
          ))}
          {s.usual !== null && s.loads.length > 2 && <div><dt>{t.session.usual}</dt><dd>{did({ sets: null, reps: null, load: s.usual })}</dd></div>}
          {Object.entries(s.more ?? {}).map(([k, v]) => <div key={k}><dt>{capital(k)}</dt><dd>{typeof v === "number" ? amount(v) : v}</dd></div>)}
        </dl>
      ) : (
        <>
          {s.more && <dl>{Object.entries(s.more).map(([k, v]) => <div key={k}><dt>{capital(k)}</dt><dd>{typeof v === "number" ? amount(v) : v}</dd></div>)}</dl>}
          <p className="note">{t.session.never}</p>
        </>
      )}
    </details>
  );
}

const did = (d: Pick<Time, "sets" | "reps" | "load">) => dose({ sets: d.sets ?? undefined, reps: d.reps ?? undefined, load: d.load || undefined });
