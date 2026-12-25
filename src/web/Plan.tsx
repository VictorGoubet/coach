import type { Compared } from "../server/exercises.ts";
import type { Exercise } from "../server/schemas.ts";
import { amount, capital, spoken } from "./client.ts";
import { t } from "./language.ts";
import { Text } from "./Text.tsx";

/** "- Bench press: 4 × 8" reads best as a name and what to do, side by side. */
function Content({ content }: { content: string }) {
  const rows = content.split("\n").filter((l) => l.trim()).map((l) => l.match(/^\s*[-*]\s+(.{1,60}?)\s*:\s+(.+)$/));
  if (!rows.length || !rows.every((r) => r !== null)) return <Text>{content}</Text>;
  return <dl>{rows.map((r, i) => <div key={i}><dt>{r[1]!.replaceAll("**", "")}</dt><dd>{r[2]!.replaceAll("**", "")}</dd></div>)}</dl>;
}

/** What to do in a session, in words and exercise by exercise. */
export function Plan({ content, exercises = [] }: { content?: string | undefined; exercises?: Exercise[] | undefined }) {
  return (
    <>
      {content && <Content content={content} />}
      {exercises.length > 0 && (
        <dl>
          {exercises.map((e, i) => (
            <div key={i}><dt>{names(e)}{e.note && <small>{e.note}</small>}</dt><dd>{dose(e)}</dd></div>
          ))}
        </dl>
      )}
    </>
  );
}

const names = (e: Exercise) => capital([e.name, ...(e.or ?? [])].join(t.program.or));
const span = (v: number | [number, number]) => (typeof v === "number" ? amount(v) : t.range(amount(v[0]), amount(v[1])));

/** "3 × 8 to 12 · 60 kg", with whatever part of it is known. */
function dose({ sets, reps, unit, load, effort }: Pick<Exercise, "sets" | "reps" | "unit" | "load" | "effort">): string {
  const each = reps === undefined ? "" : `${span(reps)}${unit ? ` ${unit}` : sets === undefined ? ` ${t.program.reps}` : ""}`;
  const work = sets === undefined ? each : each ? `${span(sets)} × ${each}` : t.program.sets(span(sets));
  return [work, load !== undefined && (typeof load === "number" ? spoken({ value: load, unit: "kg" }) : `${span(load)} kg`), effort].filter(Boolean).join(" · ");
}

export function PlannedAndDone({ compared }: { compared: Compared[] }) {
  return (
    <section>
      <h3>{t.program.planned_and_done}</h3>
      <dl>
        {compared.map(({ planned, done }, i) => (
          <div key={i}>
            <dt>{done ? capital(done.name) : names(planned)}<small>{t.program.planned(dose(planned) || names(planned))}</small></dt>
            <dd>{done ? dose({ sets: done.sets ?? undefined, reps: done.reps ?? undefined, load: done.load ?? undefined }) : <span className="note">{t.program.not_noted}</span>}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
