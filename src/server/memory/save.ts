import { createHash } from "node:crypto";
import { describeMeeting } from "../coach/start.ts";
import { inOrder } from "../data/db.ts";
import type { Author } from "../data/model.ts";
import { UserError } from "../data/schemas.ts";
import { TOLD } from "../data/moments.ts";
import type { Store } from "../data/store.ts";
import { normal } from "../data/vocabulary.ts";
import { toConfirm } from "../training/exercises.ts";
import { byHand, lay } from "../training/lay.ts";
import { program } from "../training/program.ts";
import { sessionsDuring } from "./events.ts";
import { putDay } from "./figures.ts";
import { saveGoals, saveTarget } from "./goals.ts";
import { type MomentInput, type PersonInput, type Save, type SaveInput, ofDay, parseSave } from "./grammar.ts";
import { type Write, begin, close, erase, set, undo } from "./history.ts";
import { type Saved, isAhead, saveMoment } from "./moments.ts";
import { known, saveLabel, tell, translate } from "./names.ts";
import { noteOfDay, saveNote } from "./notes.ts";
import { saveRoutine } from "./routines.ts";

/** An identical save within this time is the same one, sent again. */
const REPEAT_MS = 10 * 60_000;

/** Applies everything or nothing. */
export async function save(store: Store, input: SaveInput, author: Author = "coach"): Promise<Record<string, unknown>> {
  const s = parseSave(input);
  return store.write(async () => {
    if (s.undo !== undefined) {
      await undo(store, s.undo);
      await lay(store);
      return { undone: s.undo, pending_messages: (await store.leftover()).map((m) => m.id) };
    }
    const hash = createHash("sha256").update(JSON.stringify([author, s])).digest("hex");
    const before = await sentBefore(store, s, hash);
    if (before) return { ...before, already_saved: true };
    if (s.moments.some((m) => !("id" in m || "ids" in m) && !m.event && (m.status ?? "done") === "done")) await refuseTwice(store, s.messages);

    const review = s.notes.find((n) => ofDay(n) === "morning");
    if (review) await refuseReview(store, s);
    const w = await begin(store, author, hash);
    const later: Save["moments"] = [];
    if (review) for (const m of s.moments) if (await isAhead(w, m as MomentInput)) later.push(m);
    const result = await write(w, { ...s, moments: s.moments.filter((m) => !later.includes(m)), notes: s.notes.filter((n) => !review || !ofDay(n)) });
    const morning = review && (await writeReview(store, author, s, later, w.tell));
    await settleMessages(w, s);
    const { moved } = await lay(store);
    if (result.planned_changed) result.planned_changed = [...new Set([...result.planned_changed, ...moved])];
    const saved = { save: w.id, ...result, ...(morning ? { morning: morning.id, moments: inOrderOf(s, later, result.moments, morning.moments), ...(result.choices || morning.choices ? { choices: { ...result.choices, ...morning.choices } } : {}) } : {}) };
    await close(w, saved);
    return { ...saved, ...(await helps(w, s, [...saved.moments])), ...Object.fromEntries(w.tell) };
  });
}

/** What made something is the same thing for a while. What only changes it is, as long as nothing was written since. */
async function sentBefore(store: Store, s: Save, hash: string): Promise<Record<string, unknown> | undefined> {
  const since = new Date(store.now().getTime() - REPEAT_MS).toISOString();
  const same = await store.db.get<{ at: string; result: Record<string, unknown> | null; last: boolean }>("SELECT at, result, id = (SELECT max(id) FROM save WHERE author <> 'source') AS last FROM save WHERE hash = ?", hash);
  const makes = s.moments.some((m) => !("id" in m || "ids" in m)) || s.notes.some((n) => ofDay(n));
  if (same?.result && same.at >= since && (makes || same.last)) return same.result;
  if (same) await store.db.all("UPDATE save SET hash = NULL WHERE hash = ?", hash);
  return undefined;
}

/** Two conversations, or a retry worded differently, must not record the same words twice. */
async function refuseTwice(store: Store, messages: number[]): Promise<void> {
  for (const id of messages) {
    const known = await store.db.all<{ id: number; title: string }>(
      `SELECT DISTINCT m.id, coalesce(m.title, r.title, l.name) AS title FROM message x JOIN change c ON c.save = ANY(x.saves) AND c.kind = 'moment' JOIN save w ON w.id = c.save AND NOT w.undone
       JOIN moment m ON m.id = c.ref JOIN label l ON l.id = m.type LEFT JOIN routine r ON r.id = m.routine WHERE x.id = ? AND l.kind <> 'event' AND m.status = 'done' AND ${TOLD} ORDER BY m.id`, id,
    );
    if (known.length)
      throw new UserError(
        `Nothing was saved: message ${id} already gave ${known.map((m) => `moment ${m.id} "${m.title}"`).join(", ")}. To correct it, give its \`id\`. To add something else, send again without ${id} in \`messages\`.`, 409,
      );
  }
}

async function refuseReview(store: Store, { routines }: Save): Promise<void> {
  const today = await store.today();
  const done = (await store.notesOn("morning")).find((n) => n.title === today);
  if (done) throw new UserError(`The review of today is already done: "${done.text}". Nothing was saved. If something new came up since, send this again without it.`);
  if (routines.length) throw new UserError("The review of the morning changes days, never the program: put what you would change in its idea, and change it in another save once they agreed.");
}

/** The review is a write of its own, so that putting back what it changed undoes nothing else. */
async function writeReview(store: Store, author: Author, s: Save, later: Save["moments"], told: Write["tell"]): Promise<{ id: number; moments: number[][]; choices: Result["choices"] }> {
  const w = await begin(store, author);
  w.tell = told;
  for (const n of s.notes) if (ofDay(n) && n.text) await noteOfDay(w, ofDay(n)!, n.text);
  // Before the day begins, a figure of today is what to expect of it.
  const saved = await inOrder(later as MomentInput[], (m) => saveMoment(w, m.figures && !m.status && !m.choose ? { ...m, status: "planned" } : m));
  await close(w, { morning: w.id });
  return { id: w.id, moments: saved.map((all) => all.map((x) => x.id)), choices: choicesOf(saved.flat()) };
}
/** The numbers in the order they were asked, whichever write made them. */
function inOrderOf(s: Save, later: Save["moments"], now: number[], then: number[][]): number[] {
  const [first, second] = [[...now], [...then]];
  return s.moments.flatMap((m) => (later.includes(m) ? second.shift()! : first.splice(0, "ids" in m && m.ids ? m.ids.length : (m as MomentInput).repeat_weeks ?? 1)));
}

const choicesOf = (saved: Saved[]): Record<number, number[]> | undefined => (saved.some((m) => m.options) ? Object.fromEntries(saved.flatMap((m) => (m.options ? [[m.id, m.options]] : []))) : undefined);

interface Result {
  moments: number[];
  notes?: number[];
  /** The ways each day can go, to choose one later. */
  choices?: Record<number, number[]>;
  /** The sessions ahead that moved with the program. */
  planned_changed?: number[];
}
/** In the order that lets each thing name what comes before it. A session changed comes last: what was done followed it as it was. */
async function write(w: Write, s: Save): Promise<Result> {
  if (s.person) await savePerson(w, s.person);
  for (const l of s.labels.toSorted((a, b) => Number(b.kind === "measure") - Number(a.kind === "measure"))) await saveLabel(w, l);
  const agreed = new Set((await w.store.agreedSessions()).map((r) => normal(r.title)));
  const why = s.routines.find((r) => r.why)?.why;
  const changed: number[] = [];
  const routines = (known: boolean) => inOrder(s.routines.filter((r) => agreed.has(normal(r.title)) === known), async (r) => changed.push(...(await saveRoutine(w, r, r.why ?? why))));
  await routines(false);
  const saved: Saved[] = (await inOrder(s.moments, (m) => saveMoment(w, m as MomentInput))).flat();
  const notes = await inOrder(s.notes, (n) => (ofDay(n) && n.id === undefined && !n.title ? noteOfDay(w, ofDay(n)!, n.text ?? "") : saveNote(w, n)));
  for (const t of s.targets) await saveTarget(w, t);
  if (s.goals) await saveGoals(w, s.goals);
  for (const { id, ...photo } of s.photos) {
    if (photo.moment) await w.store.mustExist("moment", photo.moment, "Moment");
    await set(w, "photo", id, photo);
  }
  await routines(true);
  for (const m of saved) if (m.unsettled) tell(w, "unsettled", m.id);
  const choices = choicesOf(saved);
  return {
    moments: saved.map((m) => m.id), ...(notes.length ? { notes } : {}), ...(choices ? { choices } : {}),
    ...(s.routines.length ? { planned_changed: [...new Set(changed)] } : {}),
  };
}

/** What is worth doing next, or asking, after this write. */
async function helps(w: Write, s: Save, moments: number[]): Promise<Record<string, unknown>> {
  const { store } = w;
  const take = (key: string) => { const ids = (w.tell.get(key) ?? []) as number[]; w.tell.delete(key); return ids; };
  const unsettled = take("unsettled");
  const rows = moments.length ? await w.db.all<{ id: number; name: string; key: string; code: string | null; kind: string; figures: boolean }>(
    `SELECT m.id, l.name, l.key, l.code, l.kind, EXISTS (SELECT 1 FROM value v WHERE v.moment = m.id AND v.trust <> 'planned') AS figures FROM moment m JOIN label l ON l.id = m.type WHERE m.id IN (${moments.join(", ")}) AND m.status = 'done'`) : [];
  const layouts = await store.layouts();
  const plain = rows.filter((r) => r.figures && r.kind === "activity" && r.code !== "other" && r.code !== "rest" && !layouts.has(r.key)).map((r) => r.name);
  const guesses = w.author === "coach" ? (await inOrder(rows.map((r) => r.id), (id) => toConfirm(store, id))).flat() : [];
  const shaped = s.routines.some((r) => r.ended || r.rename || r.activity || r.days || r.or_days || r.times || r.when || r.figures) && !s.notes.some((n) => n.topic && normal(n.topic) === normal("program"));
  const events = s.moments.filter((m) => m.event && !("id" in m));
  const answer = {
    pending_messages: (await store.leftover()).map((m) => m.id),
    types_without_layout: [...new Set(plain)],
    ask_what_the_watch_saw: guesses,
    program_summary_still_says: shaped ? (await program(store))?.summary : undefined,
    first_meeting: s.person?.meeting ? ((await describeMeeting(store)) ?? "Over.") : undefined,
    to_do: s.routines.length ? await byHand(store) : undefined,
    sessions_during: unsettled.length ? await sessionsDuring(store, unsettled, events.length ? null : w.today) : undefined,
  };
  return Object.fromEntries(Object.entries(answer).filter(([key, v]) => key === "pending_messages" || (Array.isArray(v) ? v.length || key === "sessions_during" : v)));
}

async function savePerson(w: Write, { language, height, meeting, ...person }: PersonInput): Promise<void> {
  await set(w, "person", 1, { ...person, ...(language ? { language } : {}) });
  if (meeting) await w.db.all("UPDATE person SET meeting = coalesce(meeting, '{}') || ?::jsonb", JSON.stringify(meeting));
  if (language) await translate(w, language);
  if (height === null) {
    const code = (await known(w)).coded("measure", "height");
    for (const v of await w.db.all<{ id: number }>("SELECT id FROM value WHERE measure = ? AND moment IS NULL", code?.id ?? 0)) await erase(w, "value", v.id);
  } else if (height !== undefined) await putDay(w, "height", w.today, height);
}

/** Each message keeps the writes that came from it. */
async function settleMessages(w: Write, { messages, nothing }: Save): Promise<void> {
  for (const [ids, state] of [[messages, "handled"], [nothing, "nothing"]] as const)
    for (const id of ids) {
      await w.store.mustExist("message", id, "Message");
      await w.db.all("UPDATE message SET state = ?, saves = CASE WHEN ? THEN saves || ?::int ELSE saves END WHERE id = ?", state, state === "handled", w.id, id);
    }
}
