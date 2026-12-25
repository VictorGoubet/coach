import { useState } from "react";
import type { Compared } from "../server/exercises.ts";
import type { Did, Option } from "../server/names.ts";
import type { Exercise } from "../server/schemas.ts";
import { api, amount, capital, spoken } from "./client.ts";
import { t } from "./language.ts";
import { Text } from "./Text.tsx";

/** "- Bench press: 4 × 8" reads best as a name and what to do, side by side. */
export function Content({ content }: { content: string }) {
  const rows = content.split("\n").filter((l) => l.trim()).map((l) => l.match(/^\s*[-*]\s+(.{1,60}?)\s*:\s+(.+)$/));
  if (!rows.length || !rows.every((r) => r !== null)) return <Text>{content}</Text>;
  return <dl>{rows.map((r, i) => <div key={i}><dt>{r[1]!.replaceAll("**", "")}</dt><dd>{r[2]!.replaceAll("**", "")}</dd></div>)}</dl>;
}

/** What to do in a session, in words and exercise by exercise. */
export function Plan({ content, exercises = [], brief = false }: { content?: string | undefined; exercises?: Exercise[] | undefined; /** Without the notes. */ brief?: boolean }) {
  return (
    <>
      {content && <Content content={content} />}
      {exercises.length > 0 && (
        <dl>
          {exercises.map((e, i) => (
            <div key={i}><dt>{names(e)}{e.note && !brief && <small>{e.note}</small>}</dt><dd>{dose(e)}</dd></div>
          ))}
        </dl>
      )}
    </>
  );
}

const names = (e: Exercise) => capital([e.name, ...(e.or ?? []).map((o) => (typeof o === "string" ? o : o.name))].join(t.program.or));
type Span = number | [number, number];
const span = (v: Span) => (typeof v === "number" ? amount(v) : t.range(amount(v[0]), amount(v[1])));

/** 90 seconds are 1 min 30. */
export function restTime(rest: Span): string {
  const one = (s: number) => (s < 60 ? t.session.seconds(amount(s)) : t.session.minutes(Math.floor(s / 60), Math.round(s % 60)));
  return typeof rest === "number" ? one(rest) : t.range(one(rest[0]), one(rest[1]));
}

/** "3 × 8 to 12 · 60 kg", with whatever part of it is known. */
export function dose({ sets, reps, unit, load, effort, per_hand }: Pick<Option, "sets" | "reps" | "unit" | "load" | "effort" | "per_hand">): string {
  const each = reps === undefined ? "" : `${span(reps)}${unit ? ` ${unit}` : sets === undefined ? ` ${t.program.reps}` : ""}`;
  const work = sets === undefined ? each : each ? `${span(sets)} × ${each}` : t.program.sets(span(sets));
  const weight = load !== undefined && (typeof load === "number" ? spoken({ value: load, unit: "kg" }) : `${span(load)}\u00a0kg`);
  return [work, weight && (per_hand ? `${weight} ${t.session.per_hand}` : weight), effort].filter(Boolean).join(" · ");
}

/** One tap says that the watch meant this exercise. */
export function PlannedAndDone({ compared, entry, onChange }: { compared: Compared[]; entry: number; onChange: () => void }) {
  const [error, setError] = useState("");
  const confirm = (was: string, is: string) =>
    api("save", { method: "POST", body: { exercises: [{ entry_id: entry, was, is }] } }).then(() => (setError(""), onChange()), () => setError(t.session.ask_coach));
  return (
    <section>
      <h3>{t.program.planned_and_done}</h3>
      {error && <p className="alert">{error}</p>}
      <dl>
        {compared.map(({ planned, done, maybe }, i) => (
          <div key={i}>
            <dt>
              {done ? capital(done.name) : names(planned)}<small>{t.program.planned(dose(planned) || names(planned))}</small>
              {maybe && <small>{t.session.watch_saw([maybe.name, seen(maybe)].filter(Boolean).join(", "), maybe.as)} <button className="inline" onClick={() => confirm(maybe.name, maybe.as)}>{t.session.yes}</button></small>}
            </dt>
            <dd>{done ? seen(done) : <span className="note">{t.program.not_noted}</span>}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
const seen = (d: Did) => dose({ sets: d.sets ?? undefined, reps: d.reps ?? undefined, load: d.load ?? undefined });
