import { isDeepStrictEqual } from "node:util";
import type { Planned } from "../data/model.ts";
import { type Exercise, type ProgramSpec, UserError, parseExercises } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { withoutNulls } from "../data/vocabulary.ts";
import type { StepChange } from "../memory/grammar.ts";
import { addDays, longDay } from "../time.ts";
import { known } from "./cards.ts";
import { describeExercise } from "./exercises.ts";
import { type Option, optionsOf, same } from "./names.ts";

export interface Program extends ProgramSpec {
  updated_at: string;
  /** Latest first. The first version has no reason to give. */
  changes: { at: string; why: string }[];
}

/** One title for each thing it says, after what it is. */
function chapters(text: string): { summary: string; blocks: { type: "text"; title: string; body: string }[] } {
  const [summary, ...rest] = text.split(/^## /m);
  return { summary: summary!.trim(), blocks: rest.map((part) => { const [title, ...body] = part.split("\n"); return { type: "text", title: title!.trim(), body: body.join("\n").trim() }; }) };
}

/** What was agreed, as it stands today. */
export async function program(store: Store): Promise<Program | null> {
  const [sessions, note] = [await store.agreedSessions(), (await store.notesOn("program")).findLast((n) => !n.ended)];
  if (!note && !sessions.length) return null;
  const phases = await store.db.all<{ title: string; from: string; to: string | null; text: string }>("SELECT m.title, m.start_day AS \"from\", m.end_day AS \"to\", m.text FROM moment m JOIN label l ON l.id = m.type WHERE l.kind = 'event' AND l.code = 'phase' ORDER BY m.start_day, m.id");
  const versions = await store.db.all<{ at: string; why: string }>(
    `SELECT w.at, r.why FROM routine r JOIN LATERAL (SELECT c.save FROM change c WHERE c.kind = 'routine' AND c.ref = r.id AND c.was->'row'->>'why' IS DISTINCT FROM r.why AND c.save > (SELECT min(save) FROM change WHERE kind = 'routine') ORDER BY c.id DESC LIMIT 1) c ON true JOIN save w ON w.id = c.save ORDER BY w.at DESC, r.id`,
  );
  const { summary, blocks } = chapters(note?.text ?? "");
  return {
    title: note?.title ?? "", ...(summary ? { summary } : {}), ...(note?.from_day ? { from: note.from_day } : {}), ...(note?.to_day ? { to: note.to_day } : {}),
    ...(phases.length ? { phases: phases.map(({ title, from, to, text }) => ({ title, from, ...(to ? { to } : {}), ...(text ? { text } : {}) })) } : {}), ...(sessions.length ? { sessions } : {}), ...(blocks.length ? { blocks } : {}),
    updated_at: [note?.at ?? "", versions[0]?.at ?? ""].sort().at(-1)!, changes: versions.filter((v, i) => v.why && v.why !== versions[i + 1]?.why),
  };
}

/** The exercises of a session as they do them now: what they lifted since the program gave its load, when it is more. */
export async function asLately(store: Store, title: string, day: string): Promise<Exercise[]> {
  const versions = (await store.versionsOf(title)).map((v) => ({ at: v.from, exercises: v.session.exercises ?? [] }));
  const loadIn = (exercises: Exercise[], name: string) => exercises.flatMap(optionsOf).find((o) => same(o.name, name))?.load;
  const step = await known(store);
  const lifted = <T extends Option>(o: T): T => {
    if (o.load === undefined) return o;
    const changed = versions.findIndex((v) => !isDeepStrictEqual(loadIn(v.exercises, o.name), o.load));
    const since = versions.at(changed < 0 ? -1 : changed - 1)!.at;
    const { loads, last } = step(o);
    const now = last?.guessed ? undefined : loads.findLast((l) => l.day > since && l.day <= day)?.load;
    return now !== undefined && now > (typeof o.load === "number" ? o.load : o.load[1]) ? { ...o, load: now } : o;
  };
  return (versions[0]?.exercises ?? []).map((e) => ({ ...lifted(e), ...(e.or ? { or: e.or.map((o) => (typeof o === "string" ? o : lifted(o))) } : {}) }));
}

/** What a change of exercise leaves behind: it said something of the other one. */
const OWN = ["load", "per_hand", "gear", "effort", "note", "more", "or", "pick"] as const;

/** Where an exercise is, under its name or that of what does as well. */
function placeOf(exercises: Exercise[], name: string): number {
  const exact = exercises.findIndex((e) => same(e.name, name));
  return exact < 0 ? exercises.findIndex((e) => optionsOf(e).some((o) => same(o.name, name))) : exact;
}

/** What does as well, with one of them replaced, changed or removed. */
function orOf(or: NonNullable<Exercise["or"]>, was: string, name: string, change: Dose | null): object[] | null {
  const kept = or.map((o) => (typeof o === "string" ? { name: o } : o)).flatMap((o) => (!same(o.name, was) ? [o] : !change ? [] : [withoutNulls(same(was, name) ? { ...o, ...change } : { name, ...change })]));
  return kept.length ? kept : null;
}

type Dose = Omit<StepChange, "instead_of" | "after">;
const none = (exercises: Exercise[], name: string) => `No exercise is called "${name}". There are: ${exercises.map((e) => e.name).join(", ") || "none"}.`;

/** One exercise replaced, changed, removed, moved or added. In words when it cannot be. */
function changedStep(exercises: Exercise[], name: string, change: StepChange | null): Exercise[] | string {
  const { instead_of: was = name, after, ...dose } = change ?? {};
  const place = placeOf(exercises, was);
  const found = exercises[place];
  if (after !== undefined) {
    const rest = found ? exercises.toSpliced(place, 1) : exercises;
    const at = placeOf(rest, after);
    return at < 0 ? none(rest, after) : parseExercises(rest.toSpliced(at + 1, 0, withoutNulls({ ...found, ...dose, name: found && was === name ? found.name : name }) as Exercise));
  }
  if (!found) {
    // Without its sets or its repetitions, it is more likely a name that was misspelt.
    if (was !== name || !change || (change.sets === undefined && change.reps === undefined)) return `${none(exercises, was)} To add one, give its \`sets\` or its \`reps\`.`;
    return parseExercises([...exercises, withoutNulls({ name, ...dose }) as Exercise]);
  }
  if (!same(found.name, was)) return parseExercises(exercises.with(place, withoutNulls({ ...found, or: orOf(found.or!, was, name, change && dose) }) as Exercise));
  if (!change) return exercises.toSpliced(place, 1);
  const old: Record<string, unknown> = { ...found };
  if (!same(name, found.name)) for (const key of [...OWN, "name"] as const) delete old[key];
  return parseExercises(exercises.with(place, withoutNulls({ name, ...old, ...dose }) as Exercise));
}

/** The exercises with what changes of them, by their names. */
export function adjusted(exercises: Exercise[], changes: Record<string, StepChange | null>): Exercise[] {
  return Object.entries(changes).reduce((list, [name, change]) => {
    const next = changedStep(list, name, change);
    if (typeof next === "string") throw new UserError(next);
    return next;
  }, exercises);
}

/** What was really done of a session: one thing of each choice, the first unless they said which, and what was not as planned. */
export function done(exercises: Exercise[], except: Record<string, StepChange | null>): Option[] {
  let list = exercises.flatMap((e): Exercise[] => (e.pick ? optionsOf(e).slice(0, e.pick) : [e]));
  for (const [name, change] of Object.entries(except)) {
    const { instead_of: was = name, after: _after, ...dose } = change ?? {};
    const place = placeOf(list, was);
    const option = change && place >= 0 ? optionsOf(list[place]!).find((o) => same(o.name, name)) : undefined;
    const next = option ? parseExercises(list.with(place, withoutNulls({ ...option, ...dose }) as Exercise)) : changedStep(list, name, change && { ...change, instead_of: place < 0 ? change.instead_of : list[place]!.name });
    if (typeof next === "string") throw new UserError(`As planned, except: ${next}`);
    list = change === null && place >= 0 ? list.toSpliced(place, 1) : next;
  }
  return list.map((e) => optionsOf(e)[0]!);
}

/** Still to come, even if something in life puts it on hold. */
export const ahead = (p: Planned) => p.state === "planned" || p.state === "paused";

/** What is agreed must reach the calendar, or Today stays empty. */
export async function unplanned(store: Store): Promise<string | undefined> {
  const agreed = await program(store);
  const today = await store.today();
  if (!agreed?.sessions?.length || (agreed.to && agreed.to < today)) return undefined;
  if ((await store.planned(addDays(today, 1), addDays(today, 14))).some(ahead)) return undefined;
  return "The program is agreed but none of its sessions is planned for the next two weeks, so nothing can be moved, adapted or counted: create the planned items now, 3 to 4 weeks ahead. When the day is free, give a start and an end.";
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
    ...(p.blocks ?? []).map((b) => `${b.title}:\n${b.type === "text" ? b.body : b.type === "list" ? b.items.join("; ") : [b.columns, ...b.rows].map((r) => r.join(" | ")).join("; ")}`),
    ...p.changes.slice(0, 3).map((c) => `- Changed on ${c.at.slice(0, 10)}: ${c.why}`),
  ].filter(Boolean).join("\n");
}
