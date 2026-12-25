import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { type Language, LANGUAGE_CODES } from "../languages/index.ts";
import { type Value, inOrder } from "./db.ts";
import type { Activity, MeasureRow, WatchDay, WatchValue } from "./model.ts";
import { measureSchema, parse } from "./schemas.ts";
import type { Store } from "./store.ts";
import { type WatchName, DETAILS, normal, subjectName, unwanted, watchName } from "./vocabulary.ts";

/** A figure of an exercise, as a source gave it. */
export interface Detail {
  measure_id: number;
  value: number;
  guessed: boolean | null;
}

/**
 * Activities go straight into the journal. The recent ones also wait, like messages, for the coach to say what they
 * were, and so do those of a day with something told, planned or given by another source: until then they count for nothing.
 */
export async function saveActivities(store: Store, source: string, activities: Activity[], recent: boolean): Promise<void> {
  if (!activities.length) return;
  await store.write(async () => {
    const { db } = store;
    const { language, watch_exercises } = await store.person();
    const seen = new Set((await db.all<{ uid: string }>("SELECT uid FROM source_seen WHERE uid LIKE ?", `${source}-activity-%`)).map((r) => r.uid));
    const refused = await refusedMeasures(store);
    const waiting = new Map(
      (await db.all<{ uid: string; id: number }>(
        "SELECT uid, id FROM message m WHERE source = 'watch' AND state = 'pending' AND NOT EXISTS (SELECT 1 FROM message_link WHERE message_id = m.id)",
      )).map((m) => [m.uid, m.id]),
    );
    for (const a of activities) {
      const uid = `${source}-activity-${a.id}`;
      let message = waiting.get(uid);
      if (seen.has(uid) && message === undefined) {
        await completeActivity(store, uid, a.values.filter((v) => DETAILS.includes(v.key) && !refused(v)));
        continue;
      }
      const unsure = (await db.get(
        `SELECT 1 FROM entry WHERE person_id = ? AND day = ? AND replaced_by IS NULL AND (auto IS NULL OR (auto <> 'day' AND data->>'source' <> ?))
         UNION ALL SELECT 1 FROM planned WHERE person_id = ? AND start_day <= ? AND end_day >= ? AND silence <> 'unknown' AND said IS DISTINCT FROM 'cancelled' LIMIT 1`,
        store.personId, a.day, source, store.personId, a.day, a.day,
      )) !== undefined;
      await db.all("INSERT INTO source_seen VALUES (?) ON CONFLICT DO NOTHING", uid);
      if ((recent || unsure) && message === undefined)
        message = await store.insert(
          "INSERT INTO message (person_id, uid, at, session, source, text, state) VALUES (?, ?, ?, 'watch', 'watch', ?, 'pending')",
          store.personId, uid, store.now().toISOString(), [a.text, watch_exercises && a.recognised].filter(Boolean).join("\n"),
        );
      const type = subjectName(a.kind, language);
      const title = a.name || type.charAt(0).toUpperCase() + type.slice(1);
      const id = await store.insert(
        `INSERT INTO entry (person_id, type, title, day, time, text, data, estimated, uid, auto, created_at) VALUES (?, ?, ?, ?, ?, '', ?, false, ?, ?, ?)`,
        store.personId, type, title, a.day, a.time ?? null, JSON.stringify({ source, id: a.id, kind: a.kind }), uid, unsure ? "waiting" : "activity", store.now().toISOString(),
      );
      for (const v of a.values)
        if (!refused(v)) await db.all("INSERT INTO measure_value (measure_id, entry_id, value, guessed) VALUES (?, ?, ?, ?)", await watchMeasure(store, v), id, v.value!, DETAILS.includes(v.key));
      await store.index("entry", id, a.day, type, `${title}\n${type}`);
      if (message !== undefined) await db.all("INSERT INTO message_link (message_id, kind, ref) VALUES (?, 'entry', ?)", message, id);
    }
  });
}

/** Gives a known activity, or what the coach wrote in its place, the details it lacks. */
export async function completeActivity(store: Store, uid: string, values: WatchValue[]): Promise<void> {
  if (!values.length) return;
  const last = await store.db.get<{ id: number; checked: boolean }>(
    `WITH RECURSIVE chain(id, next) AS (SELECT id, replaced_by FROM entry WHERE uid = ? UNION ALL SELECT e.id, e.replaced_by FROM entry e JOIN chain c ON e.id = c.next)
     SELECT id, (SELECT data->>'checked' IS NOT NULL FROM entry WHERE id = chain.id) AS checked FROM chain WHERE next IS NULL`, uid,
  );
  if (!last) return;
  const details = await inOrder(values, async (v): Promise<Detail> => ({ measure_id: await watchMeasure(store, v), value: v.value!, guessed: true }));
  // What the person said these exercises were stays.
  if (last.checked) return;
  await addDetails(store, last.id, details);
  for (const d of details)
    await store.db.all("UPDATE measure_value SET guessed = true WHERE entry_id = ? AND measure_id = ? AND value = ? AND guessed IS NULL", last.id, d.measure_id, d.value);
}

/** Details under a name the entry already uses are left out: what was told wins. */
export async function addDetails(store: Store, entry: number, values: Detail[]): Promise<void> {
  const names = new Map((await store.measures()).map((m) => [m.id, m.name]));
  const told = new Set((await store.db.all<{ measure_id: number }>("SELECT measure_id FROM measure_value WHERE entry_id = ?", entry)).map((v) => names.get(v.measure_id)));
  for (const v of values)
    if (!told.has(names.get(v.measure_id))) await store.db.all("INSERT INTO measure_value (measure_id, entry_id, value, guessed) VALUES (?, ?, ?, ?)", v.measure_id, entry, v.value, v.guessed);
}

/** The figures the person erased. */
export async function refusedMeasures(store: Store): Promise<(v: WatchValue) => boolean> {
  const erased = new Set((await store.db.all<{ uid: string }>("SELECT uid FROM source_seen WHERE uid LIKE 'measure-%'")).map((r) => r.uid));
  return (v) => LANGUAGE_CODES.some((l) => erased.has(unwanted(watchName(v, l))));
}

/** The figures of each day, stored as they are. When two sources give the same one, the first keeps the day. */
export async function saveDays(store: Store, source: string, days: WatchDay[]): Promise<void> {
  if (!days.length) return;
  await store.write(async () => {
    const { db } = store;
    const refused = await refusedMeasures(store);
    const range = [days[0]!.day, days.at(-1)!.day];
    const seen = new Set((await db.all<{ uid: string }>("SELECT uid FROM source_seen WHERE uid LIKE ?", `${source}-day-%`)).map((r) => r.uid));
    const taken = new Set(
      (await db.all<{ day: string; measure_id: number }>(
        "SELECT e.day, v.measure_id FROM entry e JOIN measure_value v ON v.entry_id = e.id WHERE e.auto = 'day' AND e.day BETWEEN ? AND ? AND e.uid NOT LIKE ?", ...range, `${source}-%`,
      )).map((r) => `${r.day} ${r.measure_id}`),
    );
    type Known = { id: number; uid: string; data: { hashes?: Record<string, string>; texts?: Record<string, string> }; replaced_by: number | null };
    const known = new Map((await db.all<Known>("SELECT id, uid, data, replaced_by FROM entry WHERE auto = 'day' AND day BETWEEN ? AND ?", ...range)).map((e) => [e.uid, e]));
    for (const { day, sources } of days) {
      const uid = `${source}-day-${day}`;
      const old = known.get(uid);
      if (seen.has(uid) || old?.replaced_by) continue;
      const [hashes, texts] = [{ ...old?.data.hashes }, { ...old?.data.texts }];
      const changed: WatchValue[] = [];
      for (const [name, part] of Object.entries(sources)) {
        const values = part.values.filter((v) => !refused(v));
        const hash = createHash("sha256").update(JSON.stringify([values, part.text])).digest("base64url").slice(0, 16);
        if (hashes[name] === hash) continue;
        hashes[name] = hash;
        texts[name] = part.text;
        changed.push(...values);
      }
      if (old && isDeepStrictEqual({ hashes, texts }, old.data)) continue;
      const row: Value[] = [Object.values(texts).filter(Boolean).join(" "), JSON.stringify({ hashes, texts })];
      let id = old?.id;
      if (id === undefined)
        id = await store.insert(
          "INSERT INTO entry (text, data, person_id, type, title, day, estimated, uid, auto, created_at) VALUES (?, ?, ?, 'watch', 'Watch', ?, false, ?, 'day', ?)",
          ...row, store.personId, day, uid, store.now().toISOString(),
        );
      else await db.all("UPDATE entry SET text = ?, data = ? WHERE id = ?", ...row, id);
      for (const v of changed) {
        const measure = await watchMeasure(store, v);
        if (taken.has(`${day} ${measure}`)) continue;
        if (old) await db.all("DELETE FROM measure_value WHERE entry_id = ? AND measure_id = ?", id, measure);
        await db.all("INSERT INTO measure_value (measure_id, entry_id, value) VALUES (?, ?, ?)", measure, id, v.value!);
      }
    }
  });
}

/** The measure the person already follows under this name, in any language, or a new one named in theirs. */
export async function watchMeasure(store: Store, v: WatchValue, suffixed = false): Promise<number> {
  const { language } = await store.person();
  const names = [language, ...LANGUAGE_CODES.filter((l) => l !== language)].map((l) => watchName(v, l, suffixed));
  const subjects = DETAILS.includes(v.key) ? wordsFor(store, v, names) : [];
  // An exercise may have been kept in the words of the source under a name in the person's language.
  for (const { name, subject } of [...names, ...names.flatMap(({ name }) => subjects.map((subject) => ({ name, subject })))]) {
    const known = await store.matchMeasure(name, subject);
    if (!known) continue;
    if (known.unit !== v.unit && !suffixed) return watchMeasure(store, v, true);
    await settleDetail(store, known, v, names);
    return known.id;
  }
  const [{ name, subject }, ...others] = names as [WatchName, ...WatchName[]];
  const aliases = [...new Set(others.map((o) => o.subject ?? o.name))].filter((a) => a !== (subject ?? name));
  await store.saveMeasure(parse(measureSchema, { name, subject, aliases, unit: v.unit, daily: v.daily, description: v.description }));
  const created = (await store.matchMeasure(name, subject))!;
  await settleDetail(store, created, v, names);
  return created.id;
}

export function wordsFor(store: Store, v: WatchValue, names: WatchName[]): string[] {
  return [...new Set([...names.map((n) => n.subject ?? ""), (v.subject ?? "").replaceAll("_", " ")])].filter(Boolean);
}

/** An exercise takes its name in the language of its measure, unless someone gave it another, and keeps its muscle. */
export async function settleDetail(store: Store, known: MeasureRow, v: WatchValue, names: WatchName[]): Promise<void> {
  if (!DETAILS.includes(v.key)) return;
  // A source may write one exercise in two ways, which are one in the person's language.
  const words = new Set(wordsFor(store, v, names).map(normal));
  const twin = (await store.measures()).find((m) => m.id !== known.id && m.name === known.name && m.unit === known.unit && m.subject !== null && words.has(normal(m.subject)));
  if (twin) {
    await store.db.all("DELETE FROM measure_value v USING measure_value kept WHERE v.measure_id = ? AND kept.measure_id = ? AND kept.entry_id = v.entry_id AND kept.value = v.value", twin.id, known.id);
    await store.mergeMeasure(twin.id, known.id);
    known = (await store.measures()).find((m) => m.id === known.id)!;
  }
  const wanted = (names.find((n) => normal(n.name) === normal(known.name)) ?? names[0]!).subject ?? null;
  const theirs = known.subject !== null && known.subject !== wanted && wordsFor(store, v, names).some((n) => normal(n) === normal(known.subject!));
  const part = known.part ?? v.part ?? null;
  if (!theirs && part === known.part) return;
  const aliases = theirs ? [...new Set([...known.aliases, known.subject!])].filter((a) => a !== wanted) : known.aliases;
  await store.db.all("UPDATE measure SET subject = ?, aliases = ?, part = ? WHERE id = ?", theirs ? wanted : known.subject, JSON.stringify(aliases), part, known.id);
  store.changed();
}

/** What the coach wrote stays; the types a source gave follow, or a sport would show twice. */
export async function setLanguage(store: Store, language: Language): Promise<void> {
  await store.db.all("UPDATE person SET language = ? WHERE id = ?", language, store.personId);
  const kinds = await store.db.all<{ kind: string }>("SELECT DISTINCT data->>'kind' AS kind FROM entry WHERE auto IN ('activity', 'waiting')");
  for (const { kind } of kinds) {
    const type = subjectName(kind, language);
    for (const other of LANGUAGE_CODES)
      await store.db.all("INSERT INTO layout SELECT person_id, ?, spec FROM layout WHERE person_id = ? AND type = ? ON CONFLICT DO NOTHING", normal(type), store.personId, normal(subjectName(kind, other)));
    await store.db.all("UPDATE search_index SET type = ? WHERE kind = 'entry' AND ref IN (SELECT id FROM entry WHERE auto IN ('activity', 'waiting') AND data->>'kind' = ?)", type, kind);
    await store.db.all("UPDATE entry SET type = ? WHERE auto IN ('activity', 'waiting') AND data->>'kind' = ?", type, kind);
  }
}
