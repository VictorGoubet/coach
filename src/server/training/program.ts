import { isDeepStrictEqual } from "node:util";
import type { AgreedSession, Planned } from "../data/model.ts";
import { type Adjustment, type Changed, type Exercise, type ProgramInput, type ProgramSpec, UserError, parseExercises } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { normal, sessionNamed, undecided, withoutNulls } from "../data/vocabulary.ts";
import { savePlanned } from "../memory/planned.ts";
import { addDays, dayNumber, longDay, weekStart } from "../time.ts";
import { known } from "./cards.ts";
import { describeExercise } from "./exercises.ts";
import { type Option, optionsOf, same } from "./names.ts";

export interface Program extends ProgramSpec {
  updated_at: string;
  /** Latest first. The first version has no reason to give. */
  changes: { at: string; why: string }[];
}

/** What is over, or no longer in the program, keeps the content it had. */
async function keepPast(store: Store, before: AgreedSession[], after: AgreedSession[]): Promise<void> {
  const today = await store.today();
  for (const p of await store.db.all<{ id: number; title: string; end_day: string }>("SELECT id, title, end_day FROM planned WHERE person_id = ? AND content = '' AND exercises = '[]'::jsonb", store.personId)) {
    const had = sessionNamed(before, p.title);
    if (had && (had.content || had.exercises?.length || had.aim || had.duration) && (p.end_day < today || !sessionNamed(after, p.title)))
      await store.db.all("UPDATE planned SET content = ?, exercises = ?, aim = coalesce(aim, ?), duration = coalesce(duration, ?) WHERE id = ?", had.content ?? "", JSON.stringify(had.exercises ?? []), had.aim ?? null, had.duration ?? null, p.id);
  }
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
    `SELECT w.at, r.why FROM routine r JOIN LATERAL (SELECT c.save FROM change c WHERE c.kind = 'routine' AND c.ref = r.id AND c.was->'row'->>'why' IS DISTINCT FROM r.why ORDER BY c.id DESC LIMIT 1) c ON true JOIN save w ON w.id = c.save ORDER BY w.at DESC, r.id`,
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

/** Only the given parts change, and null removes one. Every change keeps its reason. */
export async function saveProgram(store: Store, { why, purge_history, ...change }: ProgramInput): Promise<void> {
  const old = await store.db.get<{ spec: ProgramSpec }>("SELECT spec FROM program WHERE person_id = ? ORDER BY id DESC LIMIT 1", store.personId);
  const spec = withoutNulls({ ...old?.spec, ...change }) as Partial<ProgramSpec>;
  if (!spec.title) throw new UserError("A program needs a title.");
  if (spec.from && spec.to && spec.to < spec.from) throw new UserError("The program ends before it starts.");
  const changed = !old || !isDeepStrictEqual(old.spec, JSON.parse(JSON.stringify(spec)));
  if (changed) {
    if (old && !why) throw new UserError('Say why the program changes, in one sentence for the person: "why".');
    await keepPast(store, old?.spec.sessions ?? [], spec.sessions ?? []);
    await store.db.all("INSERT INTO program (person_id, spec, why, at) VALUES (?, ?, ?, ?)", store.personId, JSON.stringify(spec), old ? why! : "", store.now().toISOString());
    store.changed();
  }
  if (purge_history) {
    await store.db.all("DELETE FROM program WHERE person_id = ? AND id < (SELECT max(id) FROM program WHERE person_id = ?)", store.personId, store.personId);
    if (!changed) await store.db.all("UPDATE program SET why = '' WHERE person_id = ?", store.personId);
  }
}

/** What a change of exercise leaves behind: it said something of the other one. */
const OWN = ["load", "per_hand", "gear", "effort", "note", "more", "or", "pick"] as const;

/** Where an exercise is, under its name or that of what does as well. */
function placeOf(exercises: Exercise[], name: string): number {
  const exact = exercises.findIndex((e) => same(e.name, name));
  return exact < 0 ? exercises.findIndex((e) => optionsOf(e).some((o) => same(o.name, name))) : exact;
}

/** What does as well, with one of them replaced, changed or removed. */
function orOf(or: NonNullable<Exercise["or"]>, was: string, is: Changed["is"]): object[] | null {
  const kept = or.map((o) => (typeof o === "string" ? { name: o } : o)).flatMap((o) => (!same(o.name, was) ? [o] : !is ? [] : [withoutNulls(is.name && !same(is.name, was) ? is : { ...o, ...is })]));
  return kept.length ? kept : null;
}

/** One exercise replaced, changed, removed or added. */
function adjusted(exercises: Exercise[], { was, is, after }: Pick<Adjustment, "was" | "is" | "after">): Exercise[] | string {
  const at = (name: string) => placeOf(exercises, name);
  const there = `There are: ${exercises.map((e) => e.name).join(", ") || "none"}.`;
  if (was === undefined) {
    if (!is?.name) return "To add an exercise, give its name in `is`. To change or remove one, say which one in `was`.";
    const place = after === undefined ? exercises.length - 1 : at(after);
    if (after !== undefined && place < 0) return `No exercise is called "${after}". ${there}`;
    return parseExercises(exercises.toSpliced(place + 1, 0, withoutNulls(is) as Exercise));
  }
  const place = at(was);
  if (place < 0) return `No exercise is called "${was}". ${there}`;
  const found = exercises[place]!;
  if (!same(found.name, was)) return parseExercises(exercises.with(place, withoutNulls({ ...found, or: orOf(found.or!, was, is ?? null) }) as Exercise));
  if (!is) return exercises.toSpliced(place, 1);
  const old: Record<string, unknown> = { ...found };
  if (is.name && !same(is.name, found.name)) for (const key of OWN) delete old[key];
  return parseExercises(exercises.with(place, withoutNulls({ ...old, ...is }) as Exercise));
}

/** What was really done of a session: one thing of each choice, the first unless they said which, and what was not as planned. */
export function done(exercises: Exercise[], except: Changed[]): Option[] {
  let list = exercises.flatMap((e): Exercise[] => (e.pick ? optionsOf(e).slice(0, e.pick) : [e]));
  for (const change of except) {
    const { was, is } = change;
    const place = was === undefined ? -1 : placeOf(list, was);
    const option = is && place >= 0 ? optionsOf(list[place]!).find((o) => same(o.name, is.name ?? was!)) : undefined;
    const next = option ? parseExercises(list.with(place, withoutNulls({ ...option, ...is, name: option.name }) as Exercise)) : adjusted(list, place < 0 ? change : { ...change, was: list[place]!.name });
    if (typeof next === "string") throw new UserError(`As planned, except: ${next}`);
    list = next;
  }
  return list.map((e) => optionsOf(e)[0]!);
}

/** One session of the program changed without sending the others. Those to come keep its name, and move with its days. */
async function reshape(store: Store, session: AgreedSession, sessions: AgreedSession[], set: NonNullable<Adjustment["set"]>, coming: Planned[], why: string | undefined): Promise<number[]> {
  const next = withoutNulls({ ...session, ...set }) as AgreedSession;
  const other = sessionNamed(sessions, next.title);
  if (other && other !== session) throw new UserError(`Adjust: another session is already called "${next.title}".`);
  const [gone, added] = [(session.days ?? []).filter((d) => !next.days?.includes(d)), (next.days ?? []).filter((d) => !session.days?.includes(d))];
  const today = await store.today();
  const changed: number[] = [];
  for (const p of coming) {
    const day = p.start === p.end ? added[gone.indexOf(dayNumber(p.start))] : undefined;
    const start = day === undefined ? p.start : addDays(weekStart(p.start), day - 1);
    const change = { ...(start !== p.start && start >= today ? { start, end: start } : {}), ...(next.title === session.title ? {} : { title: next.title }) };
    if (Object.keys(change).length) await savePlanned(store, { id: p.id, ...change });
    changed.push(p.id);
  }
  await saveProgram(store, { sessions: sessions.map((s) => (s === session ? next : s)), why });
  return changed;
}

/** Changes one exercise or one session of the program, with the sessions to come, or of a single day. Gives the planned items changed. */
export async function adjust(store: Store, changes: Adjustment[]): Promise<number[]> {
  const changed: number[] = [];
  const write = async (id: number, exercises: Exercise[]) => {
    // The first change of a day stops following the program, so it takes the words along.
    const [item] = await store.plannedById([id]);
    await savePlanned(store, { id, exercises, content: item!.content, aim: item!.aim, duration: item!.duration });
    changed.push(id);
  };
  const must = (result: Exercise[] | string) => {
    if (typeof result === "string") throw new UserError(`Adjust: ${result}`);
    return result;
  };
  for (const change of changes) {
    if (change.planned_id !== undefined) {
      const [item] = await store.plannedById([change.planned_id]);
      if (!item) throw new UserError(`Planned item ${change.planned_id} does not exist.`, 404);
      if (undecided(item)) throw new UserError(`Adjust: "${item.title}" has several ways to go. Choose one first, or change its \`choices\`.`);
      await write(item.id, must(adjusted(item.exercises, change)));
      continue;
    }
    const sessions = await store.agreedSessions();
    const session = sessionNamed(sessions, change.session!);
    if (!session) throw new UserError(`Adjust: no session of the program is called "${change.session}". There are: ${sessions.map((s) => s.title).join(", ") || "none"}.`);
    const today = await store.today();
    const coming = (await store.planned(today, "9999-12-31")).filter((p) => ahead(p) && normal(p.title) === normal(session.title));
    const own = new Set((await store.db.all<{ id: number }>("SELECT id FROM planned WHERE person_id = ? AND (content <> '' OR exercises <> '[]'::jsonb)", store.personId)).map((r) => r.id));
    if (!change.upcoming) for (const p of coming) if (!own.has(p.id)) await write(p.id, p.exercises);
    if (change.set) {
      changed.push(...(await reshape(store, session, sessions, change.set, change.upcoming ? coming : [], change.why)));
      continue;
    }
    const exercises = must(adjusted(session.exercises ?? [], change));
    await saveProgram(store, { sessions: sessions.map((s) => (s === session ? { ...s, exercises } : s)), why: change.why });
    if (!change.upcoming) continue;
    for (const p of coming) {
      if (!own.has(p.id)) changed.push(p.id);
      else {
        const result = adjusted(p.exercises, change);
        if (typeof result !== "string") await write(p.id, result);
      }
    }
  }
  return [...new Set(changed)];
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
