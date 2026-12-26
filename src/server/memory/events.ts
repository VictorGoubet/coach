import { isDeepStrictEqual } from "node:util";
import type { Value } from "../data/db.ts";
import type { Pain, PlannedState } from "../data/model.ts";
import { type Save, UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { addDays, weekStart } from "../time.ts";
import { type WeekItem, usual } from "../training/session.ts";

/** How far to look when nobody knows when it ends. */
const OPEN_DAYS = 9;

/** One figure a day: said again, it takes the place of the first. */
function painAfter(old: Pain | null, { place = old?.place, side = old?.side ?? null, level, day }: NonNullable<Save["events"][number]["pain"]>, today: string): Pain {
  if (!place) throw new UserError("Say where it hurts: `place`.");
  const on = day ?? today;
  const levels = level === undefined ? (old?.levels ?? []) : [...(old?.levels ?? []).filter((l) => l.day !== on), { day: on, level }].sort((a, b) => a.day.localeCompare(b.day));
  return { place, side, levels };
}

/** `unsettled` when the sessions it covers may have to change again: not for a note, a feeling, or a pain that eases. */
export async function saveEvent(store: Store, input: Save["events"][number]): Promise<{ id: number; unsettled: boolean } | undefined> {
  const id = "id" in input ? input.id : undefined;
  if (id !== undefined) await store.mustExist("event", id, "Event");
  const old = id === undefined ? undefined : (await store.events()).find((e) => e.id === id);
  store.changed();
  if (id !== undefined && "remove" in input && input.remove) {
    await store.db.all("DELETE FROM message_link WHERE kind = 'event' AND ref = ?", id);
    await store.unindex("event", id);
    await store.db.all("DELETE FROM event WHERE id = ?", id);
    return undefined;
  }
  const start = input.start ?? old?.start ?? (await store.today());
  // Moving the start alone moves a one-day event as a whole.
  const end = input.end !== undefined ? input.end : !old || (input.start && old.end === old.start) ? start : old.end;
  const [title, type, note] = [(input.title ?? old?.title)!, input.type ?? old?.type ?? "", input.note ?? old?.note ?? ""];
  if (end !== null && end < start) throw new UserError(`"${title}" ends before it starts.`);
  const today = await store.today();
  const pain = input.pain === undefined ? (old?.pain ?? null) : input.pain && painAfter(old?.pain ?? null, input.pain, end !== null && end < today ? end : start > today ? start : today);
  const row: Value[] = [title, type, start, end, (input.effect ?? old?.effect)!, note, input.ask_on === undefined ? (old?.ask_on ?? null) : input.ask_on, input.feeling === undefined ? (old?.feeling ?? null) : input.feeling, input.ask ?? old?.ask ?? "", JSON.stringify(pain)];
  const saved = id ?? (await store.insert("INSERT INTO event (title, type, start_day, end_day, effect, note, ask_on, feeling, ask, pain, person_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", ...row, store.personId));
  if (id !== undefined) await store.db.all("UPDATE event SET title = ?, type = ?, start_day = ?, end_day = ?, effect = ?, note = ?, ask_on = ?, feeling = ?, ask = ?, pain = ? WHERE id = ?", ...row, id);
  if (input.about) await store.db.all("UPDATE event SET about = ? WHERE id = ?", input.about, saved);
  await store.index("event", saved, start, type, [title, note, pain?.place].filter(Boolean).join("\n"));
  store.changed();
  const levels = pain?.levels ?? [];
  const worse = levels.length > 1 && levels.at(-1)!.level > levels.at(-2)!.level && !isDeepStrictEqual(levels, old?.pain?.levels);
  return { id: saved, unsettled: !old || old.start !== start || old.end !== end || old.effect !== (input.effect ?? old.effect) || worse };
}

/** The sessions of this week and the next an event falls on, so that the coach settles them at once. Without a known end, or when it only changed, only the next ones. */
export async function sessionsDuring(store: Store, ids: number[], from: string | null): Promise<{ planned: number | null; title: string; start: string; end: string; state: PlannedState }[]> {
  const found = new Map<string, Pick<WeekItem, "id" | "title" | "start" | "end" | "state">>();
  const today = await store.today();
  const horizon = addDays(weekStart(today), 13);
  for (const e of (await store.events()).filter((x) => ids.includes(x.id) && x.effect !== "none")) {
    const open = e.end ?? addDays(e.start > today ? e.start : today, OPEN_DAYS);
    const to = open < horizon ? open : horizon;
    const planned = (await store.planned(e.start, to)).filter((p) => p.silence !== "unknown" && p.state !== "cancelled" && p.state !== "confirmed");
    for (const p of [...planned, ...(await usual(store, e.start > today ? e.start : today, to))]) if (from === null || p.end >= from) found.set(`${p.id} ${p.title} ${p.start}`, p);
  }
  return [...found.values()].slice(0, 30).map(({ id, title, start, end, state }) => ({ planned: id, title, start, end, state }));
}
