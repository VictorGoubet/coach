import { isDeepStrictEqual } from "node:util";
import { describeExercise } from "./exercises.ts";
import type { ProgramInput, ProgramSpec } from "./schemas.ts";
import { UserError } from "./schemas.ts";
import type { Store } from "./store.ts";
import { addDays, longDay } from "./time.ts";

export interface Program extends ProgramSpec {
  updated_at: string;
  /** Latest first. The first version has no reason to give. */
  changes: { at: string; why: string }[];
}

/** What was agreed, as it stands today. */
export async function program(store: Store): Promise<Program | null> {
  const versions = await store.db.all<{ spec: ProgramSpec; why: string; at: string }>("SELECT spec, why, at FROM program WHERE person_id = ? ORDER BY id DESC", store.personId);
  const [last] = versions;
  return last ? { ...last.spec, updated_at: last.at, changes: versions.filter((v) => v.why).map(({ at, why }) => ({ at, why })) } : null;
}

/** Only the given parts change, and null removes one. Every change keeps its reason. */
export async function saveProgram(store: Store, { why, purge_history, ...change }: ProgramInput): Promise<void> {
  const old = await store.db.get<{ spec: ProgramSpec }>("SELECT spec FROM program WHERE person_id = ? ORDER BY id DESC LIMIT 1", store.personId);
  const spec = Object.fromEntries(Object.entries({ ...old?.spec, ...change }).filter(([, v]) => v !== null && v !== undefined)) as Partial<ProgramSpec>;
  if (!spec.title) throw new UserError("A program needs a title.");
  if (spec.from && spec.to && spec.to < spec.from) throw new UserError("The program ends before it starts.");
  const changed = !old || !isDeepStrictEqual(old.spec, JSON.parse(JSON.stringify(spec)));
  if (changed) {
    if (old && !why) throw new UserError('Say why the program changes, in one sentence for the person: "why".');
    await store.db.all("INSERT INTO program (person_id, spec, why, at) VALUES (?, ?, ?, ?)", store.personId, JSON.stringify(spec), old ? why! : "", store.now().toISOString());
  }
  if (purge_history) {
    await store.db.all("DELETE FROM program WHERE person_id = ? AND id < (SELECT max(id) FROM program WHERE person_id = ?)", store.personId, store.personId);
    if (!changed) await store.db.all("UPDATE program SET why = '' WHERE person_id = ?", store.personId);
  }
}

/** What is agreed must reach the calendar, or Today stays empty. */
export async function unplanned(store: Store): Promise<string | undefined> {
  const agreed = await program(store);
  const today = await store.today();
  if (!agreed?.sessions?.length || (agreed.to && agreed.to < today)) return undefined;
  if ((await store.planned(addDays(today, 1), addDays(today, 14))).some((p) => p.state === "planned")) return undefined;
  return "The program is agreed but none of its sessions is planned for the next two weeks, so their page is empty: create the planned items now, 3 to 4 weeks ahead. When the day is free, give a start and an end.";
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const named = (days: number[]) => days.map((d) => DAYS[d - 1]).join(", ");

/** The same thing in words, for the coach. */
export function describeProgram(p: Program): string {
  const span = [p.from && `from ${longDay(p.from)}`, p.to && `to ${longDay(p.to)}`].filter(Boolean).join(" ");
  return [
    `${p.title}${span && ` (${span})`}`,
    p.summary,
    ...(p.phases ?? []).map((x) => `- Phase ${x.title}${x.from ? `, from ${x.from}` : ""}${x.to ? `, to ${x.to}` : ""}${x.text ? `: ${x.text}` : ""}`),
    ...(p.sessions ?? []).map((x) =>
      [`- ${[x.group, x.title].filter(Boolean).join(" / ")} (${[x.optional && "optional", x.when, x.days && named(x.days), x.or_days && `can be ${named(x.or_days)}`, x.times && `${x.times} times a week`, x.duration].filter(Boolean).join(", ") || "any time"})`, x.aim && `  Why: ${x.aim}`, x.content?.replace(/^/gm, "  "), ...(x.exercises ?? []).map((e) => `  ${describeExercise(e)}`)].filter(Boolean).join("\n"),
    ),
    ...(p.blocks ?? []).map((b) => `- ${b.title}: ${b.type === "text" ? b.body : b.type === "list" ? b.items.join("; ") : [b.columns, ...b.rows].map((r) => r.join(" | ")).join("; ")}`),
    ...p.changes.slice(0, 3).map((c) => `- Changed on ${c.at.slice(0, 10)}: ${c.why}`),
  ].filter(Boolean).join("\n");
}
