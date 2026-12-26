import { type ReactNode, useState } from "react";
import { addDays } from "../../server/time.ts";
import type { Rhythm as Found } from "../../server/progress/planned.ts";
import type { Program as Agreed } from "../../server/training/program.ts";
import type { lived } from "../../server/training/done.ts";
import { capital, localToday, shortDay, useApi, useKept } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { During } from "../parts/Events.tsx";
import { Rhythm } from "../parts/Rhythm.tsx";
import { ANY, DayMark, SessionRows, about } from "../parts/SessionRows.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert, Waiting } from "../ui/State.tsx";
import { Grid, Text } from "../ui/Text.tsx";

type Phase = NonNullable<Agreed["phases"]>[number];

/** Past this many sessions in a week, choosing a sport helps. */
const MANY = 8;

const SCREENS = ["program", "rhythm", "agreed"] as const;

/** The weeks as they really go, how they went so far, then what they come from. */
export function Program({ shown }: { shown: (typeof SCREENS)[number] }) {
  const [next, setNext] = useKept("next week", false);
  return (
    <>
      <header className="turn">
        <div><p>{shown === "program" ? t.week[next ? "next" : "current"] : t.week.about[shown]}</p><h1>{t.tabs.program}</h1></div>
        {shown === "program" && (
          <>
            <button aria-label={t.week.current} disabled={!next} onClick={() => setNext(false)}><Icon name="back" /></button>
            <button aria-label={t.week.next} disabled={next} onClick={() => setNext(true)}><Icon name="next" /></button>
          </>
        )}
      </header>
      <div className="segments" role="group">
        {SCREENS.map((name) => <a key={name} href={`#${name}`} aria-current={name === shown}>{t.week.tabs[name]}</a>)}
      </div>
      {shown === "program" && <Sessions key={String(next)} next={next} />}
      {shown === "rhythm" && <Trend />}
      {shown === "agreed" && <Base />}
    </>
  );
}

function Trend() {
  const { data, error } = useApi<Found>("rhythm");
  return data ? <Rhythm {...data} /> : <Waiting data={data} error={error} />;
}

/** What is meant for every week. How it was built stays one tap away. */
function Base() {
  const { data, error } = useApi<Agreed | null>("program");
  const phase = data?.phases?.[currentPhase(data.phases)];
  const groups = [...Map.groupBy((data?.sessions ?? []).map((agreed, i) => ({ agreed, number: i + 1 })), (x) => x.agreed.group ?? "")];
  return (
    <>
      <Waiting data={data} error={error} />
      {phase && <p className="lead">{[phase.title, phase.to && t.program.span(undefined, shortDay(phase.to))].filter(Boolean).join(", ")}</p>}
      {groups.map(([name, found]) => (
        <section key={name} className="sessions">
          {name && <h3>{name}</h3>}
          {found.map(({ agreed, number }) => (
            <div key={number}>
              <a href={`#session-${number}`}>
                <DayMark days={agreed.days || agreed.or_days ? [...(agreed.days ?? []), ...(agreed.or_days ?? [])] : ANY} choice={!agreed.days || !!agreed.or_days} />
                <span><b>{agreed.title}</b><span className="note">{about(agreed, agreed.exercises?.length ?? 0) || t.session.any_day}</span></span>
                <Icon name="next" />
              </a>
            </div>
          ))}
        </section>
      ))}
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
                {b.type === "table" && <Grid columns={b.columns} rows={b.rows} />}
              </Fold>
            ))}
            {data.changes.length > 0 && (
              <Fold title={t.program.changes} note={capital(shortDay(data.changes[0]!.at.slice(0, 10)))}>
                <ul className="plain changes">{data.changes.map((c, i) => <li key={i}><span className="note">{capital(shortDay(c.at.slice(0, 10)))}</span>{c.why}</li>)}</ul>
              </Fold>
            )}
          </section>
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

const currentPhase = (phases: Phase[]) => phases.findLastIndex((p) => p.from !== undefined && p.from <= localToday() && (!p.to || p.to >= localToday()));

function Phases({ phases }: { phases: Phase[] }) {
  const day = localToday();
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

/** Everything there is to do that week, whatever the day. */
function Sessions({ next }: { next: boolean }) {
  const { data, error } = useApi<Awaited<ReturnType<typeof lived>>>(next ? "week?next=1" : "week");
  const [chosen, setChosen] = useState("");
  if (!data) return <Waiting data={data} error={error} />;
  const types = [...Map.groupBy(data.items.filter((x) => x.type), (x) => x.type.toLowerCase())];
  const items = data.items.filter((x) => !chosen || x.type.toLowerCase() === chosen);
  const groups = [...Map.groupBy(items, (x) => x.agreed?.group ?? "")];
  return (
    <>
      <p className="lead">{[t.range(shortDay(data.from), shortDay(addDays(data.from, 6))), data.program && (data.adjusted ? t.week.adjusted : t.week.as_usual)].filter(Boolean).join(" · ")}</p>
      {types.length > 1 && data.items.length > MANY && (
        <div className="chips">
          {[["", data.items] as const, ...types].map(([type, found]) => <button key={type} aria-pressed={chosen === type} onClick={() => setChosen(type)}>{type ? capital(found[0]!.type) : t.all} <small>{found.length}</small></button>)}
        </div>
      )}
      <Alert>{error}</Alert>
      {!items.length && <section><p className="note">{t.nothing_planned}</p></section>}
      {groups.map(([name, found]) => (
        <section key={name} className="sessions">
          {name && <h3>{name}</h3>}
          <SessionRows items={found} monday={data.from} today={data.today} mark />
        </section>
      ))}
      <During from={data.from} today={data.today} />
    </>
  );
}
