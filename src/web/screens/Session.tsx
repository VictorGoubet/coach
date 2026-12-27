import { useState } from "react";
import type { Planned } from "../../server/data/model.ts";
import type { Block, Step, Time } from "../../server/training/cards.ts";
import type { SessionPage } from "../../server/training/session.ts";
import { lastDay, possibleDays, stateOf, takesPlace } from "../../server/training/days.ts";
import { api, amount, capital, dayMonth, shortDay, weekday } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { daysOf } from "../lib/week.ts";
import { Content, did, dose, restTime } from "../parts/Plan.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert } from "../ui/State.tsx";
import { Text } from "../ui/Text.tsx";

export type Say = ReturnType<typeof useSaid>["say"];

/** For what could have taken place, and that nothing already tells. */
const sayable = (p: Planned, today: string) => p.start <= today && !p.told && takesPlace(p);

/** Says how a session went, and takes it back. */
export function useSaid(reload: () => void) {
  const [error, setError] = useState("");
  const say = async (p: Planned, today: string, status: "planned" | "done" | "missed") => {
    const last = lastDay(p);
    // Free within the week: ticked, it keeps the day it was done.
    const day = p.start !== p.end && status === "done" ? { day: last < today ? last : today } : {};
    try {
      await api("save", { method: "POST", body: { moments: [{ id: p.id, ...day, status }] } });
      setError("");
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return { say, error };
}

export function SayActions({ planned, today, say }: { planned: Planned; today: string; say: Say }) {
  if (!sayable(planned, today)) return null;
  const state = stateOf(planned, today);
  const answer = (said: "done" | "missed") => (
    <button aria-pressed={state === said} onClick={() => say(planned, today, planned.state === said ? "planned" : said)}>{state === said && <Icon name="check" />}{said === "done" ? t.session.done : t.session.missed}</button>
  );
  return <div className="actions say">{answer("done")}{answer("missed")}</div>;
}

/** What the session depends on. The coach says which one it is, with them. */
export function Choices({ planned: { choices, chosen } }: { planned: Planned }) {
  if (!choices.length) return null;
  return (
    <ol className="choices">
      {choices.map((c, i) => <li key={i} className={chosen === null ? "" : chosen === i + 1 ? "picked" : "other"}><span className="note">{t.session.if(c.if)}</span><b>{c.title}</b>{(c.duration || c.aim) && <span className="note">{[c.duration, c.aim].filter(Boolean).join(" · ")}</span>}</li>)}
    </ol>
  );
}

/** What there is to do, step by step. */
export function Session({ session, reload }: { session: SessionPage; reload: () => void }) {
  const { say, error } = useSaid(reload);
  const { agreed, planned, blocks, content } = session;
  const placed = planned && { ...planned, ...(planned.done_on ? { start: planned.done_on, end: planned.done_on } : {}) };
  const [first, ...others] = placed ? possibleDays(placed) : [];
  const day = placed ? (others.length ? t.any_time_until(weekday(lastDay(placed))) : dayMonth(first!)) : agreed && daysOf(agreed);
  const drawn = blocks.some((b) => b.steps.some((s) => s.options.some((o) => o.picture)));
  return (
    <>
      <Alert>{error}</Alert>
      <header>
        <p>{[capital(session.type), day && capital(day), planned?.time].filter(Boolean).join(" · ")}</p>
        <h1>{session.title}</h1>
      </header>
      <p className="facts">{[session.duration, drawn && t.session.size(stepsIn(blocks)), (planned ?? agreed)?.optional && t.program.optional].filter(Boolean).map((x) => <span key={String(x)}>{x}</span>)}</p>
      {session.aim && <p className="lead">{session.aim}</p>}
      {planned?.why && <p className="lead">{planned.why}</p>}
      {planned && <SayActions planned={planned} today={session.today} say={say} />}
      {planned && planned.choices.length > 0 && <section><Choices planned={planned} /></section>}
      {content && <section><Content content={content} /></section>}
      {blocks.map((b, i) => <BlockCard key={i} block={b} first={1 + stepsIn(blocks.slice(0, i))} />)}
      {!content && !blocks.length && !planned?.choices.length && <section><p className="note">{t.session.empty}</p></section>}
      <p className="note">{t.session.to_change}</p>
    </>
  );
}

const stepsIn = (blocks: Block[]) => blocks.reduce((sum, b) => sum + b.steps.length, 0);

function BlockCard({ block: { circuit, steps }, first }: { block: Block; first: number }) {
  const rest = steps.at(-1)?.options[0]?.rest;
  return (
    <section className={steps.length > 1 ? "exercises circuit" : "exercises"}>
      {steps.length > 1 && <h3>{t.session.together}<small>{[circuit, rest !== undefined && t.session.rest(restTime(rest))].filter(Boolean).join(" · ")}</small></h3>}
      {steps.map(({ pick, options }, i) => (
        <div key={i} className="choice">
          {pick && <p className="note">{t.session.pick(pick, options.length)}</p>}
          {options.map((o, k) => <StepRow key={k} step={o} number={k ? null : first + i} other={k > 0 && !pick} quiet={steps.length > 1} />)}
        </div>
      ))}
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
          <strong>{dose(s) || (s.usual !== null && dose({ load: s.usual || undefined }))}</strong>
          {line && <small>{line}</small>}
        </span>
        <Icon name="next" />
      </summary>
      {s.picture && <div className="movement" role="img" aria-label={t.session.movement(s.name)}>{[0, 1].map((f) => <img key={f} src={`/api/pictures/${s.picture}/${f}`} alt="" loading="lazy" />)}</div>}
      {s.muscles.length > 0 && <p className="facts">{s.muscles.map((m) => <span key={m}>{capital(m)}</span>)}</p>}
      {s.note && <Text>{s.note}</Text>}
      {(s.last || s.more) && (
        <dl>
          {([[t.session.last, s.last], [t.session.record, s.record]] as [string, Time | null][]).map(([label, time]) => time && (
            <div key={label}><dt>{label}<small>{[capital(shortDay(time.day)), time.guessed && t.session.by_watch].filter(Boolean).join(", ")}</small></dt><dd>{did(time)}</dd></div>
          ))}
          {s.last && s.usual !== null && s.loads.length > 2 && <div><dt>{t.session.usual}</dt><dd>{dose({ load: s.usual || undefined })}</dd></div>}
          {Object.entries(s.more ?? {}).map(([k, v]) => <div key={k}><dt>{capital(k)}</dt><dd>{typeof v === "number" ? amount(v) : v}</dd></div>)}
        </dl>
      )}
      {!s.last && <p className="note">{t.session.never}</p>}
    </details>
  );
}
