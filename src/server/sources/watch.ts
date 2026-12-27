import { createHash } from "node:crypto";
import { LANGUAGE_CODES } from "../../languages/index.ts";
import type { Label } from "../data/labels.ts";
import type { Activity, WatchDay, WatchValue } from "../data/model.ts";
import { doneOn } from "../data/moments.ts";
import type { Store } from "../data/store.ts";
import { DETAILS, subjectName, unwanted, watchName } from "../data/vocabulary.ts";
import { type Write, add, begin, close, put, set } from "../memory/history.ts";
import { saveMoment } from "../memory/moments.ts";
import { find, known, named, ownMuscle } from "../memory/names.ts";
import { answerOf } from "./match.ts";

/** What the same source gave of an activity before. Without a moment it was erased, or of no interest. */
interface Seen {
  uid: string;
  moment: number | null;
  data: { kind?: string; checked?: boolean };
}
const activityOf = (source: string, a: Pick<Activity, "id">) => `${source}-activity-${a.id}`;

/**
 * An activity is the session it answers to when only one can be. Otherwise it is a moment of its own, which counts at
 * once, unless several sessions could be it: then the coach says which. A known one gets the details it lacks.
 */
export async function saveActivities(store: Store, source: string, activities: Activity[], recent: boolean): Promise<void> {
  if (!activities.length) return;
  await store.write(async () => {
    const { db } = store;
    const { language, watch_exercises } = await store.person();
    const seen = new Map((await db.all<Seen>("SELECT uid, moment, data FROM seen WHERE uid LIKE ?", `${source}-activity-%`)).map((r) => [r.uid, r]));
    const w = await begin(store, "source");
    const refused = await refusedMeasures(store);
    const detailed = new Set((await db.all<{ moment: number }>(`SELECT DISTINCT v.moment FROM value v JOIN label l ON l.id = v.measure WHERE v.moment IS NOT NULL AND v.trust <> 'planned' AND l.code IN (${DETAILS.map((d) => `'${d}'`).join(", ")})`)).map((r) => r.moment));
    for (const a of activities) {
      const old = seen.get(activityOf(source, a));
      if (old?.moment && !old.data.checked && !detailed.has(old.moment)) await putValues(w, a, old.moment, old.uid, a.values.filter((v) => DETAILS.includes(v.key) && !refused(v)));
    }

    const fresh = activities.filter((a) => !seen.has(activityOf(source, a)));
    const filled = new Set((await db.all<{ moment: number }>("SELECT DISTINCT moment FROM seen WHERE moment IS NOT NULL")).map((r) => r.moment));
    const alone: { a: Activity; sure: boolean }[] = [];
    const keep = async (a: Activity, moment: number, { sorted, checked = false }: { sorted: boolean; checked?: boolean }) => {
      const uid = activityOf(source, a);
      const data = { source, id: a.id, kind: a.kind, ...(checked ? { checked } : {}) };
      await db.all("INSERT INTO seen (uid, moment, sorted, text, data) VALUES (?, ?, ?, ?, ?::jsonb)", uid, moment, sorted, [a.text, watch_exercises && a.recognised].filter(Boolean).join("\n"), JSON.stringify(data));
      filled.add(moment);
      await putValues(w, a, moment, uid, a.values.filter((v) => !refused(v) && !(checked && DETAILS.includes(v.key))));
    };
    for (const a of fresh) {
      const twins = fresh.some((x) => x !== a && x.day === a.day && x.kind === a.kind);
      const answer = await answerOf(store, a, { filled, twins, recent });
      if (typeof answer === "string") {
        alone.push({ a, sure: answer === "alone" });
        continue;
      }
      const moment = "moment" in answer ? answer.moment : await placed(w, answer.session, a.day);
      await take(w, moment, a);
      // The exercises they told are the right ones.
      await keep(a, moment, { sorted: !recent, checked: detailed.has(moment) });
    }
    for (const { a, sure } of alone) {
      // The one it could have been may have been taken since.
      const still = !sure && (await answerOf(store, a, { filled, twins: fresh.some((x) => x !== a && x.day === a.day && x.kind === a.kind), recent })) !== "alone";
      const type = await named(w, "activity", subjectName(a.kind, language), a.kind === subjectName(a.kind, language) ? {} : { code: a.kind });
      const title = a.name || type.name.charAt(0).toUpperCase() + type.name.slice(1);
      const moment = await add(w, "moment", { type: type.id, title, start_day: a.day, end_day: a.day, time: a.time ?? null, status: still ? "unsorted" : "done" });
      await keep(a, moment, { sorted: !recent && !still });
    }
    await close(w, {});
  });
}

/** A session of the program nobody planned takes its place in the week. */
async function placed(w: Write, { title, start, end }: { title: string; start: string; end: string }, day: string): Promise<number> {
  const [one] = await saveMoment(w, { routine: title, start: start === end ? day : start, end: start === end ? day : end, status: "planned" });
  w.tell.clear();
  return one!.id;
}
async function take(w: Write, id: number, { day, time }: Activity): Promise<void> {
  const m = (await w.db.get<{ status: string; start_day: string; end_day: string; time: string | null }>("SELECT status, start_day, end_day, time FROM moment WHERE id = ?", id))!;
  await set(w, "moment", id, { ...(m.status === "done" ? {} : { status: "done", done_on: doneOn(m, day) }), time: m.time ?? time ?? null });
}

/** What was told wins: a figure they already gave is left out. */
async function putValues(w: Write, { kind }: Activity, moment: number, uid: string, values: WatchValue[]): Promise<void> {
  const key = (measure: number, of: number | null) => `${measure} ${of}`;
  const told = new Set((await w.db.all<{ measure: number; of: number | null }>("SELECT measure, of FROM value WHERE moment = ? AND trust <> 'planned'", moment)).map((v) => key(v.measure, v.of)));
  const rows = new Map<string, { measure: number; of: number | null; value: number; trust: string }>();
  for (const v of values) {
    const [measure, of] = [await measureOf(w, v), await aboutOf(w, v, kind)];
    const [at, more] = [key(measure.id, of?.id ?? null), rows.get(key(measure.id, of?.id ?? null))];
    if (told.has(at)) continue;
    // A source may write one exercise in two ways.
    if (more) more.value = measure.daily === "sum" ? more.value + v.value! : Math.max(more.value, v.value!);
    else rows.set(at, { measure: measure.id, of: of?.id ?? null, value: v.value!, trust: DETAILS.includes(v.key) ? "guessed" : "measured" });
  }
  for (const row of rows.values()) await put(w, "value", { ...row, moment, source: uid });
}

/** The figures the person erased. */
async function refusedMeasures(store: Store): Promise<(v: WatchValue) => boolean> {
  const erased = new Set((await store.db.all<{ uid: string }>("SELECT uid FROM seen WHERE uid LIKE 'measure-%'")).map((r) => r.uid));
  return (v) => erased.size > 0 && LANGUAGE_CODES.some((l) => { const { name, subject } = watchName(v, l); return erased.has(unwanted({ name })) || erased.has(unwanted({ name, subject })); });
}

/** The figures of each day, stored as they are. When two sources give the same one, the first keeps the day. */
export async function saveDays(store: Store, source: string, days: WatchDay[]): Promise<void> {
  if (!days.length) return;
  await store.write(async () => {
    const { db } = store;
    const refused = await refusedMeasures(store);
    const range = [days[0]!.day, days.at(-1)!.day];
    const uidOf = (day: string) => `${source}-day-${day}`;
    type Day = { uid: string; moment: number | null; data: { hashes?: Record<string, string>; texts?: Record<string, string> } };
    const seen = new Map((await db.all<Day>("SELECT uid, moment, data FROM seen WHERE uid BETWEEN ? AND ?", ...range.map(uidOf))).map((e) => [e.uid, e]));
    const taken = new Set(
      (await db.all<{ day: string; measure: number; of: number | null }>("SELECT day, measure, of FROM value WHERE moment IS NULL AND routine IS NULL AND day BETWEEN ? AND ? AND (source IS NULL OR source NOT LIKE ?)", ...range, `${source}-%`)).map((r) => `${r.day} ${r.measure} ${r.of}`),
    );
    const w = await begin(store, "source");
    for (const { day, sources } of days) {
      const uid = uidOf(day);
      const old = seen.get(uid);
      if (old && (old.moment !== null || !old.data.hashes)) continue;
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
      if (old && !changed.length && JSON.stringify(old.data.hashes) === JSON.stringify(hashes)) continue;
      await db.all(
        "INSERT INTO seen (uid, sorted, text, data) VALUES (?, true, ?, ?::jsonb) ON CONFLICT (uid) DO UPDATE SET text = excluded.text, data = excluded.data", uid, Object.values(texts).filter(Boolean).join(" "), JSON.stringify({ hashes, texts }),
      );
      for (const v of changed) {
        const [measure, of] = [(await measureOf(w, v)).id, (await aboutOf(w, v))?.id ?? null];
        if (taken.has(`${day} ${measure} ${of}`)) continue;
        if (old) await db.all("DELETE FROM value WHERE source = ? AND measure = ? AND of IS NOT DISTINCT FROM ?", uid, measure, of);
        await put(w, "value", { measure, of, day, value: v.value!, trust: "measured", source: uid });
      }
    }
    await close(w, {});
  });
}

/** How an effort felt, once the source knows, unless they told it. */
export async function saveFelt(store: Store, source: string, id: string, moment: number, value: number): Promise<void> {
  await store.write(async () => {
    const w = await begin(store, "source");
    await putValues(w, { kind: "" } as Activity, moment, activityOf(source, { id }), [{ key: "felt_effort", unit: "/10", daily: "mean", value }]);
    await close(w, {});
  });
}

/** The measure the person already follows under this name, in any language, or a new one named in theirs. In another unit, it stands next to it. */
async function measureOf(w: Write, v: WatchValue): Promise<Label> {
  const { language } = await w.store.person();
  const labels = await known(w);
  const names = (suffixed: boolean) => [language, ...LANGUAGE_CODES].map((l) => watchName({ key: v.key }, l, suffixed).name);
  const there = (suffixed: boolean) => names(suffixed).map((n) => labels.find("measure", n)).find((l) => l !== undefined);
  const found = labels.coded("measure", v.key) ?? there(false);
  if (found?.unit === v.unit) return found;
  const given = { unit: v.unit, daily: v.daily, card: v.description ? { description: v.description } : {} };
  return found ? (there(true) ?? named(w, "measure", names(true)[0]!, { ...given, code: null })) : named(w, "measure", names(false)[0]!, given);
}

/** What a figure is of, when it is not of the whole activity: another sport, or an exercise and the muscle it works. */
async function aboutOf(w: Write, v: WatchValue, activity?: string): Promise<Label | null> {
  if (!v.subject || v.subject === activity) return null;
  const { language } = await w.store.person();
  const words = [...new Set([language, ...LANGUAGE_CODES].map((l) => subjectName(v.subject!, l, v.of)))];
  const [name, ...others] = words as [string, ...string[]];
  if (!DETAILS.includes(v.key)) return named(w, "activity", name);
  for (const word of [...words, v.subject.replaceAll("_", " ")]) {
    const found = await find(w, "exercise", word);
    if (!found) continue;
    if (v.part && !(await known(w)).parents(found, "muscle").length) {
      await put(w, "label_in", { label: found.id, parent: (await ownMuscle(w, v.part)).id, main: true });
      w.known = undefined;
    }
    return found;
  }
  return named(w, "exercise", name, { aliases: others, in: v.part ? [await ownMuscle(w, v.part)] : [] });
}
