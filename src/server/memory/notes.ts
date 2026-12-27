import { UserError } from "../data/schemas.ts";
import type { NoteRow } from "../data/store.ts";
import { WRITTEN, normal } from "../data/vocabulary.ts";
import type { NoteInput } from "./grammar.ts";
import { type Write, add, erase, purge, set } from "./history.ts";
import { find, named, own, putTags, tell } from "./names.ts";

const KEEPS: Record<string, NoteRow["recall"]> = { constraints: "always", goal: "always", strategy: "always", look_back: "search", research: "search" };
/** A fact in a few words, found by its title alone. */
const plain = (n: NoteRow) => n.code === null || n.code === "other" || !(WRITTEN.includes(n.code) || ["program", "morning", "idea", "phases"].includes(n.code));

/** The one meant: by its number, by its subject and title, or by its title when no subject tells it apart. */
async function meant(w: Write, { id, topic, title }: NoteInput): Promise<NoteRow | undefined> {
  const all = await w.store.notes();
  if (id !== undefined) {
    const found = all.find((n) => n.id === id);
    if (!found) throw new UserError(`Note ${id} does not exist.`, 404);
    return found;
  }
  const there = all.filter((n) => !n.ended && normal(n.title) === normal(title!));
  const label = topic === undefined ? undefined : await find(w, "topic", topic);
  return topic === undefined ? there.find(plain) : there.find((n) => normal(n.topic) === normal(label?.name ?? topic)) ?? there.find((n) => n.code === "other");
}

/** The same text with some passages changed. */
function patched({ id, title, text }: NoteRow, changes: NonNullable<NoteInput["replace"]>): string {
  return changes.reduce((now, change) => {
    const times = now.split(change.old).length - 1;
    if (times !== 1) throw new UserError(`"${title}" [note ${id}]: the passage "${change.old.slice(0, 80)}" is there ${times} times. Copy it exactly, long enough to be found once.`);
    return now.replace(change.old, () => change.new);
  }, text);
}

/** What is true without a date. What the person wrote themselves only changes for who has read it. */
export async function saveNote(w: Write, input: NoteInput): Promise<number> {
  const old = await meant(w, input);
  const text = input.replace ? old && patched(old, input.replace) : input.text;
  const says = (text !== undefined && text !== old?.text) || input.remove;
  if (old && says && w.author === "coach" && old.author === "person" && input.read !== old.version)
    throw new UserError(`The person wrote "${old.title}" themselves. Start from their version, then send again with "read": ${old.version}. Their version:\n${old.text}`, 409);
  if (input.remove) {
    if (!old) throw new UserError(`Nothing is known under "${input.title}".`, 404);
    await erase(w, "note", old.id);
    return old.id;
  }
  if (!old && text === undefined) throw new UserError(`No note is called "${input.title}": give its \`text\`.`, input.replace ? 404 : 400);
  const topic = input.topic === undefined ? (old ? undefined : await own(w, "topic", "other")) : await named(w, "topic", input.topic);
  const title = input.title ?? old!.title;
  const row = {
    ...(topic ? { topic: topic.id } : {}), title, key: normal(title), text: text ?? old!.text, recall: input.recall ?? old?.recall ?? KEEPS[topic?.code ?? ""] ?? "session",
    from_day: input.from === undefined ? (old?.from_day ?? null) : input.from, to_day: input.to === undefined ? (old?.to_day ?? null) : input.to, back_on: input.back_on === undefined ? (old?.back_on ?? null) : input.back_on,
    ended: input.ended === undefined ? (old?.ended ?? null) : input.ended ? (old?.ended ?? w.today) : null, to_check: Boolean(old?.to_check && !says && !input.purge_history),
  };
  if (row.from_day && row.to_day && row.to_day < row.from_day) throw new UserError(`"${title}" ends before it starts.`);
  const twin = row.ended ? undefined : (await w.store.notes()).find((n) => !n.ended && n.id !== old?.id && normal(n.title) === row.key && normal(n.topic) === normal(topic?.name ?? old!.topic));
  if (twin) throw new UserError(`Another note is already called "${twin.title}" [note ${twin.id}]. Change that one, or end it first.`);
  const id = old ? old.id : await add(w, "note", row);
  if (!old && w.author === "coach")
    for (const n of await w.store.notes()) if (!n.ended && n.id !== id && normal(n.title) === row.key) tell(w, "same_title", { note: id, topic: topic!.name, also: { note: n.id, topic: n.topic } });
  if (old) await set(w, "note", id, row);
  if (input.tags) await putTags(w, "note", id, input.tags);
  // Its older versions may still say what was erased.
  if (input.purge_history || (old?.to_check && says)) await purge(w, "note", [id]);
  return id;
}

/** What was said of a day, by the application itself: the review of the morning, its idea. */
export async function noteOfDay(w: Write, code: "morning" | "idea", text: string): Promise<number> {
  const topic = await own(w, "topic", code);
  return add(w, "note", { topic: topic.id, title: w.today, key: w.today, text, recall: "search" });
}
