import { createHash } from "node:crypto";
import { saveCard } from "./cards.ts";
import { inOrder } from "./db.ts";
import { saveDish } from "./dishes.ts";
import { saveDocument } from "./documents.ts";
import { noteAsPlanned, refuseTwice, saveEntry, settleActivities } from "./entries.ts";
import { saveEvent, sessionsDuring } from "./events.ts";
import { correctExercises, toConfirm } from "./exercises.ts";
import { renamed } from "./layout.ts";
import type { Author, Person } from "./model.ts";
import { emptyViews } from "./page.ts";
import { refuseContradictions, saidMissed, savePlanned } from "./planned.ts";
import { currentValue } from "./profile.ts";
import { adjust, program, saveProgram, unplanned } from "./program.ts";
import { type Save, type SaveInput, UserError, parseSave } from "./schemas.ts";
import type { LinkKind, Store } from "./store.ts";
import { normal, watchKey } from "./vocabulary.ts";
import { setLanguage } from "./watch.ts";
import { spread } from "./planned.ts";

/** An identical save within this time is the same one, sent again. */
const REPEAT_MS = 10 * 60_000;

/** Applies everything or nothing. */
export async function save(store: Store, input: SaveInput, author: Author = "coach"): Promise<Record<string, unknown>> {
  const s = parseSave(input);
  return store.write(async () => {
    const { db } = store;
    const creates = [...s.entries, ...s.planned, ...s.documents, ...s.events, ...s.views, ...s.adjust].some((item) => !("id" in item || "ids" in item));
    const hash = createHash("sha256").update(JSON.stringify([author, s])).digest("hex");
    await db.all("DELETE FROM save_log WHERE at < ?", new Date(store.now().getTime() - REPEAT_MS).toISOString());
    const before = creates && (await db.get<{ result: Record<string, unknown> }>("SELECT result FROM save_log WHERE hash = ?", hash));
    if (before) return { ...before.result, already_saved: true };
    if (s.entries.some((e) => !e.replaces)) await refuseTwice(store, s.messages);

    if (s.person?.name) await db.all("UPDATE person SET name = ? WHERE id = ?", s.person.name, store.personId);
    if (s.person?.timezone) await db.all("UPDATE person SET timezone = ? WHERE id = ?", s.person.timezone, store.personId);
    if (s.person?.language) await setLanguage(store, s.person.language);
    for (const key of ["born", "sex", "height", "shape", "body", "watch", "watch_exercises"] as const) {
      const value = s.person?.[key];
      if (value !== undefined) await db.all(`UPDATE person SET ${key} = ? WHERE id = ?`, value !== null && typeof value === "object" ? JSON.stringify(value) : value, store.personId);
    }
    store.changed();
    for (const m of s.measures) await store.saveMeasure(m);
    for (const m of s.merge_measures) await store.mergeMeasure(m.from, m.into);
    const pictures = (await inOrder(s.exercise_cards, (c) => saveCard(store, c))).filter((x) => x !== undefined);
    for (const d of s.dishes) await saveDish(store, d);
    const settled = (await inOrder(s.events, (e) => saveEvent(store, e))).filter((x) => x !== undefined);
    const [events, unsettled] = [settled.map((x) => x.id), settled.filter((x) => x.unsettled).map((x) => x.id)];
    const entries = await inOrder(s.entries, (e) => saveEntry(store, e));
    const planned = await inOrder(s.planned.flatMap(spread), (p) => savePlanned(store, p));
    await refuseContradictions(store, [...planned, ...s.entries.flatMap((e) => e.planned_id ?? [])]);
    const documents = await inOrder(s.documents, (d) => saveDocument(store, d, author));
    for (const c of s.coverage) {
      if (c.state === "unknown")
        await db.all("DELETE FROM day_coverage WHERE person_id = ? AND domain = ? AND day = ?", store.personId, normal(c.domain), c.day);
      else
        await db.all(
          `INSERT INTO day_coverage (person_id, day, domain, state) VALUES (?, ?, ?, ?)
           ON CONFLICT (person_id, domain, day) DO UPDATE SET state = excluded.state`,
          store.personId, c.day, normal(c.domain), c.state,
        );
    }
    await settleActivities(store, s.messages, s.nothing, entries);
    const noted = (await inOrder([...s.entries.entries()], ([i, e]) => noteAsPlanned(store, entries[i]!, e))).filter((x) => x !== undefined);
    await correctExercises(store, s.exercises, entries);
    const views = await inOrder(s.views, (v) => saveView(store, v));
    for (const x of s.targets) await saveTarget(store, x);
    if (s.goals) await saveGoals(store, s.goals);
    for (const l of s.layouts) await saveLayout(store, l);
    if (s.program) await saveProgram(store, s.program);
    const adjusted = await adjust(store, s.adjust);
    const guesses = author === "coach" ? (await inOrder(entries, (id) => toConfirm(store, id))).flat() : [];
    for (const x of s.traits) await saveTrait(store, x, author);
    for (const id of s.remove_views) {
      await store.mustExist("view", id, "View");
      await db.all("DELETE FROM view WHERE id = ?", id);
    }
    for (const p of s.photos) {
      await store.mustExist("photo", p.id, "Photo");
      if (p.entry_id) await store.mustExist("entry", p.entry_id, "Entry");
      if (p.caption !== undefined) await db.all("UPDATE photo SET caption = ? WHERE id = ?", p.caption, p.id);
      if (p.day !== undefined) await db.all("UPDATE photo SET day = ? WHERE id = ?", p.day, p.id);
      if (p.entry_id !== undefined) await db.all("UPDATE photo SET entry_id = ? WHERE id = ?", p.entry_id, p.id);
    }
    const refs: [LinkKind, number][] = [
      ...entries.map((id): [LinkKind, number] => ["entry", id]),
      ...planned.map((id): [LinkKind, number] => ["planned", id]),
      ...documents.map((id): [LinkKind, number] => ["document", id]),
      ...events.map((id): [LinkKind, number] => ["event", id]),
    ];
    for (const id of s.messages) {
      await store.mustExist("message", id, "Message");
      await db.all("UPDATE message SET state = 'handled' WHERE id = ?", id);
      for (const [kind, ref] of refs)
        await db.all("INSERT INTO message_link (message_id, kind, ref) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", id, kind, ref);
    }
    for (const id of s.nothing) {
      await store.mustExist("message", id, "Message");
      await db.all("UPDATE message SET state = 'nothing' WHERE id = ?", id);
    }
    const saved = { entries, planned, documents, views, ...(s.events.length ? { events } : {}) };
    if (creates) await db.all("INSERT INTO save_log VALUES (?, ?, ?)", hash, store.now().toISOString(), JSON.stringify(saved));
    const missed: number[] = [];
    for (const e of s.entries) if (e.planned_id && (await saidMissed(store, e.planned_id))) missed.push(e.planned_id);
    const emptied = s.views.length || s.person?.watch !== undefined || s.person?.watch_exercises !== undefined ? await emptyViews(store) : [];
    const summary = s.adjust.length ? (await program(store))?.summary : undefined;
    const layouts = await store.layouts();
    const unlearnt = [...new Set(s.entries.filter((e) => (e.measures.length || e.dishes.length) && !layouts.has(normal(e.type))).map((e) => e.type))];
    return {
      ...saved,
      pending_messages: (await store.leftover()).map((m) => m.id),
      ...(missed.length ? { still_missed: missed } : {}),
      ...(unsettled.length ? { sessions_during: await sessionsDuring(store, unsettled, s.events.some((e) => !("id" in e)) ? null : await store.today()) } : {}),
      ...(emptied.length ? { views_without_figures: emptied } : {}),
      ...(unlearnt.length ? { types_without_layout: unlearnt } : {}),
      ...(s.adjust.length ? { planned_changed: adjusted } : {}),
      ...(!s.program && s.adjust.some((a) => a.set) && summary ? { program_summary_still_says: summary } : {}),
      ...(pictures.some((p) => p.picture) ? { pictures_chosen: Object.fromEntries(pictures.filter((p) => p.picture).map((p) => [p.name, p.picture])) } : {}),
      ...(pictures.some((p) => p.close.length) ? { pictures_not_found: pictures.filter((p) => p.close.length).map(({ name, close }) => ({ name, close })) } : {}),
      ...(noted.length ? { noted_as_planned: noted } : {}),
      ...(guesses.length ? { ask_what_the_watch_saw: guesses } : {}),
      ...(s.program ? { to_do: await unplanned(store) } : {}),
    };
  });
}

export async function saveView(store: Store, v: Save["views"][number]): Promise<number> {
  if ("name" in v.spec) await store.findMeasure(v.spec.name, v.spec.subject);
  if (v.id !== undefined) {
    await store.mustExist("view", v.id, "View");
    await store.db.all("UPDATE view SET spec = ?, position = coalesce(?, position) WHERE id = ?", JSON.stringify(v.spec), v.position ?? null, v.id);
    return v.id;
  }
  const { last } = (await store.db.get<{ last: number }>("SELECT coalesce(max(position), 0) AS last FROM view WHERE person_id = ?", store.personId))!;
  return store.insert("INSERT INTO view (person_id, position, spec) VALUES (?, ?, ?)", store.personId, v.position ?? last + 1, JSON.stringify(v.spec));
}

export async function saveTarget(store: Store, { name, subject, value, max, per, by }: Save["targets"][number]): Promise<void> {
  const measure = await store.findMeasure(name, subject);
  if (value === null) return void (await store.db.all("DELETE FROM target WHERE measure_id = ?", measure.id));
  if (typeof max === "number" && max <= value) throw new UserError(`The target of "${name}" needs a max above its value.`);
  const start = await currentValue(store, measure, per ?? null);
  await store.db.all(
    `INSERT INTO target (measure_id, value, max, per, by_day, start_value, start_day) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (measure_id) DO UPDATE SET value = excluded.value, max = excluded.max, per = excluded.per, by_day = excluded.by_day,
       start_day = CASE WHEN target.start_value IS NULL THEN excluded.start_day ELSE target.start_day END, start_value = coalesce(target.start_value, excluded.start_value)`,
    measure.id, value, max ?? null, per ?? null, by ?? null, start, await store.today(),
  );
}

/** The whole list each time. A measure without a side to go to would say nothing. */
export async function saveGoals(store: Store, goals: NonNullable<Save["goals"]>): Promise<void> {
  const aimed = (await store.targets()).filter((x) => x.per === null).map((x) => x.measure.id);
  const linked = await inOrder(goals, async ({ title, measures, strength }): Promise<Person["goals"][number]> => ({
    title, strength,
    measures: await inOrder(measures, async ({ name, subject, better }) => {
      const m = await store.findMeasure(name, subject);
      const side = better ?? (watchKey(m) === "vo2_max" ? "up" : null);
      if (side === null && !aimed.includes(m.id)) throw new UserError(`Goal "${title}": say where "${name}" should go, with \`better\`: "up" or "down". Only a target without \`per\` says it by itself.`);
      return { id: m.id, better: side };
    }),
  }));
  await store.db.all("UPDATE person SET goals = ? WHERE id = ?", JSON.stringify(linked), store.personId);
  store.changed();
}

/** One value per name. What the person wrote themselves only changes for who has read it. */
export async function saveTrait(store: Store, { name, value, topic, was }: Save["traits"][number], author: Author): Promise<void> {
  const old = (await store.traits()).find((x) => normal(x.name) === normal(name));
  if (old && author === "coach" && old.author === "person" && value !== old.value && was !== old.value)
    throw new UserError(`The person wrote "${old.name}: ${old.value}" themselves. To change it, send again with "was": ${JSON.stringify(old.value)}.`, 409);
  if (value === null) {
    if (!old) throw new UserError(`Nothing is known under "${name}".`, 404);
    await store.db.all("DELETE FROM trait WHERE id = ?", old.id);
  } else if (old)
    await store.db.all(
      "UPDATE trait SET name = ?, value = ?, topic = ?, author = ?, at = ? WHERE id = ?",
      name, value, topic ?? old.topic, value === old.value ? old.author : author, store.now().toISOString(), old.id,
    );
  else
    await store.db.all(
      "INSERT INTO trait (person_id, topic, name, value, author, at) VALUES (?, ?, ?, ?, ?, ?)",
      store.personId, topic ?? "", name, value, author, store.now().toISOString(),
    );
}

/** Written with the names of the measures as they are, so that reading needs no guess. */
export async function saveLayout(store: Store, { type, spec }: Save["layouts"][number]): Promise<void> {
  const measures = await store.measures();
  const named = (name: string) => {
    const known = measures.find((m) => normal(m.name) === normal(name)) ?? measures.find((m) => m.subject === null && m.aliases.some((a) => normal(a) === normal(name)));
    if (!known) throw new UserError(`Layout of "${type}": no measure is called "${name}". Use the name alone, without its subject, or create it in measures.`);
    return known.name;
  };
  await store.db.all(
    "INSERT INTO layout (person_id, type, spec) VALUES (?, ?, ?) ON CONFLICT (person_id, type) DO UPDATE SET spec = excluded.spec",
    store.personId, normal(type), spec && JSON.stringify(renamed(spec, named)),
  );
}
