import { Fragment, useState } from "react";
import type { Exercise } from "../../server/data/schemas.ts";
import type { Compared } from "../../server/training/exercises.ts";
import type { Did, Option } from "../../server/training/names.ts";
import { api, amount, capital, spoken } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Alert } from "../ui/State.tsx";
import { Text } from "../ui/Text.tsx";

/** "- Bench press: 4 × 8" reads best as a name and what to do, side by side. */
export function Content({ content }: { content: string }) {
  const rows = content.split("\n").filter((l) => l.trim()).map((l) => l.match(/^\s*[-*]\s+(.{1,60}?)\s*:\s+(.+)$/));
  if (!rows.length || !rows.every((r) => r !== null)) return <Text>{content}</Text>;
  return <dl>{rows.map((r, i) => <div key={i}><dt>{r[1]!.replaceAll("**", "")}</dt><dd>{r[2]!.replaceAll("**", "")}</dd></div>)}</dl>;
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

/** What was done, a load of zero being none. */
export const did = (d: Did) => dose({ sets: d.sets ?? undefined, reps: d.reps ?? undefined, load: d.load || undefined });

/** One tap says that the watch meant this exercise. */
export function PlannedAndDone({ compared, moment, onChange }: { compared: Compared[]; moment: number; onChange: () => void }) {
  const [error, setError] = useState("");
  const confirm = (was: string, is: string) =>
    api("save", { method: "POST", body: { moments: [{ id: moment, of: { [is]: { instead_of: was } } }] } }).then(() => (setError(""), onChange()), () => setError(t.session.ask_coach));
  return (
    <section>
      <h3>{t.program.planned_and_done}</h3>
      <Alert>{error}</Alert>
      <dl>
        {compared.map(({ planned, done, maybe }, i) => (
          <div key={i}>
            <dt>
              {done[0] ? capital(done[0].name) : names(planned)}<small>{t.program.planned(dose(planned) || names(planned))}</small>
              {maybe && <small>{t.session.watch_saw([maybe.name, did(maybe)].filter(Boolean).join(", "), maybe.as)} <button className="inline" onClick={() => confirm(maybe.name, maybe.as)}>{t.session.yes}</button></small>}
            </dt>
            <dd>{done.length ? done.map((d, i) => <Fragment key={i}>{i > 0 && <br />}{did(d)}</Fragment>) : <span className="note">{t.program.not_noted}</span>}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
