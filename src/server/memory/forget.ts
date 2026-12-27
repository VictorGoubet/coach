import { isDeepStrictEqual } from "node:util";
import { LANGUAGE_CODES } from "../../languages/index.ts";
import type { Label } from "../data/labels.ts";
import { UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { codeOf, unwanted, wordOf } from "../data/vocabulary.ts";
import { reword } from "../data/words.ts";
import { only } from "../page/layout.ts";
import { type ForgetInput, parseForget } from "./grammar.ts";
import { type Thing, USED, relabel } from "./history.ts";
import { emptied } from "./moments.ts";

interface Forgotten {
  notes_to_rewrite: { id: number; topic: string; title: string }[];
  /** What the same words also gave, to erase too when it says the same thing. */
  from_the_same_words: { kind: string; id: number; title: string }[];
  reminder: string;
}

/** Really erases, words of origin and history included, and says what may still repeat the fact. */
export async function forget(store: Store, input: ForgetInput): Promise<Forgotten> {
  const f = parseForget(input);
  const { db } = store;
  return store.write(async () => {
    const [messages, flagged, days, related] = [new Set(f.messages), new Set<number>(), [] as string[], [] as Forgotten["from_the_same_words"]];
    const hadPhotos = (await store.photos()).length > 0;
    const names = await namesUsed(store, f);
    const photos = new Set(f.photos);
    for (const id of f.moments) await store.mustExist("moment", id, "Moment");
    const moments = await withAbsorbed(store, f.moments);
    for (const id of moments) for (const m of await store.linkedMessages("moment", id)) messages.add(m.id);
    for (const id of f.moments) {
      for (const p of await db.all<{ id: number }>("SELECT id FROM photo WHERE moment = ?", id)) photos.add(p.id);
      const row = (await db.get<{ start_day: string; end_day: string | null; done_on: string | null }>("SELECT start_day, end_day, done_on FROM moment WHERE id = ?", id))!;
      days.push(row.done_on ?? row.start_day, ...(row.end_day ? [row.end_day] : []));
      await forgetMoment(store, id);
    }
    for (const id of f.notes) {
      await store.mustExist("note", id, "Note");
      for (const m of await store.linkedMessages("note", id)) messages.add(m.id);
      await db.all("DELETE FROM note WHERE id = ?", id);
    }
    for (const id of f.photos) {
      await store.mustExist("photo", id, "Photo");
      await db.all("DELETE FROM photo WHERE id = ?", id);
    }
    for (const id of messages) {
      await store.mustExist("message", id, "Message");
      for (const { kind, ref } of await db.all<{ kind: Thing; ref: number }>("SELECT DISTINCT c.kind, c.ref FROM message m JOIN change c ON c.save = ANY(m.saves) WHERE m.id = ? AND c.kind IN ('moment', 'note', 'routine', 'goal') ORDER BY c.kind, c.ref", id)) {
        if ((kind === "moment" && f.moments.includes(ref)) || related.some((r) => r.kind === kind && r.id === ref)) continue;
        if (kind === "note") flagged.add(ref);
        const title = await titleOf(store, kind, ref);
        if (title !== undefined && kind !== "note") related.push({ kind, id: ref, title });
      }
      // The answer of a write repeats what it wrote.
      await db.all("UPDATE save SET result = NULL WHERE id IN (SELECT unnest(saves) FROM message WHERE id = ?)", id);
      await db.all("DELETE FROM message WHERE id = ?", id);
    }
    await forgetHistory(store, "moment", moments);
    await forgetHistory(store, "note", f.notes);
    await forgetHistory(store, "photo", [...photos]);
    for (const l of f.labels) await forgetLabel(store, l);
    await forgetNames(store, names);
    await forgetReviews(store);
    await forgetInLayouts(store);
    // The build was read in the photos.
    if (hadPhotos) await db.all("UPDATE person SET shape = NULL WHERE NOT EXISTS (SELECT 1 FROM photo)");
    const notes = (await store.notes()).filter((n) => flagged.has(n.id) || (n.from_day !== null && days.some((day) => day >= n.from_day! && day <= (n.to_day ?? day))));
    for (const n of notes) await db.all("UPDATE note SET to_check = true WHERE id = ?", n.id);
    await reword(db, f.moments, notes.map((n) => n.id));
    const { before } = (await db.get<{ before: boolean }>("SELECT to_regclass('old.entry') IS NOT NULL AS before"))!;
    return {
      from_the_same_words: related,
      notes_to_rewrite: notes.map(({ id, code, topic, title }) => ({ id, topic: code ?? topic, title })),
      reminder: "Look for the erased words with search too: another text may repeat them. A note or a session of the program that does: write it again with `purge_history: true`, which erases its older versions." + (before ? " The tables of before 2.0, kept aside until the change of version is checked, still hold these words: they go with them." : ""),
    };
  });
}

/** With those that became one with them: what they said is kept where they were erased. */
async function withAbsorbed({ db }: Store, ids: number[]): Promise<number[]> {
  const all = [...ids];
  for (let more = ids; more.length; all.push(...more))
    more = (await db.all<{ ref: number }>(
      `SELECT DISTINCT c.ref FROM change c WHERE c.kind = 'moment' AND c.ref NOT IN (${all.join(", ")}) AND NOT EXISTS (SELECT 1 FROM moment m WHERE m.id = c.ref) AND c.save IN (SELECT save FROM change WHERE kind = 'moment' AND ref IN (${more.join(", ")})) ORDER BY c.ref`,
    )).map((c) => c.ref);
  return all;
}

const titleOf = async (store: Store, kind: Thing, id: number): Promise<string | undefined> =>
  (await store.db.get<{ title: string }>(kind === "moment" ? "SELECT coalesce(m.title, r.title, l.name) AS title FROM moment m JOIN label l ON l.id = m.type LEFT JOIN routine r ON r.id = m.routine WHERE m.id = ?" : `SELECT title FROM ${kind} WHERE id = ?`, id))?.title;

/** A watch still has that day, and would bring it back: its name stays, without what it said. A day of the program would come back too: only its place stays, out of the week. */
async function forgetMoment({ db }: Store, id: number): Promise<void> {
  await db.all("DELETE FROM photo WHERE moment = ?", id);
  await db.all("UPDATE seen SET moment = NULL, sorted = true, text = '', data = '{}' WHERE moment = ?", id);
  const placed = await db.get("SELECT 1 FROM moment WHERE id = ? AND planned AND routine IS NOT NULL", id);
  if (!placed) return void (await db.all("DELETE FROM moment WHERE id = ?", id));
  await db.all("DELETE FROM moment WHERE one_of = ?", id);
  await emptied(db, id);
}

async function forgetHistory({ db }: Store, kind: Thing, ids: number[]): Promise<void> {
  if (!ids.length) return;
  await db.all(`UPDATE save SET result = NULL, hash = NULL WHERE id IN (SELECT save FROM change WHERE kind = ? AND ref IN (${ids.join(", ")}))`, kind);
  await db.all(`DELETE FROM change WHERE kind = ? AND ref IN (${ids.join(", ")})`, kind);
}

/** The reviews of the morning may say it too, in words that are not worth keeping. The day was reviewed all the same. */
async function forgetReviews({ db }: Store): Promise<void> {
  const about = (code: string) => `topic IN (SELECT id FROM label WHERE kind = 'topic' AND code = '${code}')`;
  await db.all(`UPDATE save SET result = NULL WHERE id IN (SELECT c.save FROM change c JOIN note n ON n.id = c.ref WHERE c.kind = 'note' AND n.${about("morning")})`);
  await db.all(`DELETE FROM change WHERE kind = 'moment' AND save IN (SELECT c.save FROM change c JOIN note n ON n.id = c.ref WHERE c.kind = 'note' AND n.${about("morning")})`);
  await db.all(`UPDATE note SET text = '', words = NULL WHERE ${about("morning")}`);
  await db.all(`DELETE FROM note WHERE ${about("idea")}`);
}

/** The words that said what it was, where, or how it felt. An exercise or a dish is known by itself. */
async function namesUsed({ db }: Store, { moments, notes }: Pick<ForgetInput, "moments" | "notes">): Promise<number[]> {
  const [m, n] = [moments, notes].map((ids) => `(${[0, ...(ids ?? [])].join(", ")})`);
  const rows = await db.all<{ id: number }>(
    `SELECT l.id FROM label l WHERE l.code IS NULL AND l.kind NOT IN ('measure', 'exercise', 'muscle', 'dish', 'food')
     AND l.id IN (SELECT type FROM moment WHERE id IN ${m} UNION SELECT topic FROM note WHERE id IN ${n} UNION SELECT label FROM tag WHERE moment IN ${m} OR note IN ${n} UNION SELECT of FROM value WHERE moment IN ${m})`,
  );
  return rows.map((r) => r.id);
}
async function forgetNames(store: Store, ids: number[]): Promise<void> {
  if (!ids.length) return;
  const gone = await store.db.all<{ id: number }>(`DELETE FROM label WHERE id IN (${ids.join(", ")}) AND NOT ${USED} RETURNING id`);
  await forgetHistory(store, "label", gone.map((l) => l.id));
}

/** Every figure of a measure, its targets, and what a watch would still bring. Another name only goes once nothing else uses it. */
async function forgetLabel(store: Store, { kind, name, of }: { kind: string; name: string; of?: string | undefined }): Promise<void> {
  const { db } = store;
  const labels = await store.labels();
  const found = labels.find(kind, name);
  if (!found) throw new UserError(`No ${kind} is called "${name}".`, 404);
  if (kind !== "measure") {
    if (of !== undefined) throw new UserError("`of` goes with a measure.");
    await db.all("DELETE FROM value WHERE of = ?", found.id);
    for (const table of ["step WHERE thing", "tag WHERE label"]) await db.all(`DELETE FROM ${table} = ?`, found.id);
    if (await db.get(`SELECT 1 FROM label WHERE id = ? AND ${USED}`, found.id)) throw new UserError(`"${found.name}" is what some moments, notes or sessions are. Forget these first.`);
    await db.all("DELETE FROM label WHERE id = ?", found.id);
    await relabel(db, found.id, null);
    return forgetHistory(store, "label", [found.id]);
  }
  const about = of === undefined ? undefined : labels.all.find((l) => l.kind !== "measure" && labels.find(l.kind, of) === l);
  if (of !== undefined && !about) throw new UserError(`Nothing is called "${of}".`, 404);
  const subjects = about ? [about.name, ...about.aliases] : [null];
  for (const subject of subjects) for (const n of namesOf(found)) await db.all("INSERT INTO seen (uid, sorted) VALUES (?, true) ON CONFLICT DO NOTHING", unwanted({ name: n, subject }));
  if (!about) {
    await db.all("DELETE FROM label WHERE id = ?", found.id);
    await relabel(db, found.id, null);
    return forgetHistory(store, "label", [found.id]);
  }
  await relabel(db, found.id, null, (row, owner) => row.of === about.id || (row.of === null && owner.type === about.id));
  await db.all("DELETE FROM value v USING moment m WHERE m.id = v.moment AND v.measure = ? AND v.of IS NULL AND m.type = ?", found.id, about.id);
  await db.all("DELETE FROM value WHERE measure = ? AND of = ?", found.id, about.id);
  await db.all("DELETE FROM target WHERE measure = ? AND of = ?", found.id, about.id);
}
/** Whatever the language they choose next. */
const namesOf = (m: Label) => [m.name, ...m.aliases, ...(m.code && codeOf("measure", m.code) ? LANGUAGE_CODES.map((l) => wordOf("measure", m.code!, l)) : [])];

/** A layout must not go on naming a measure that was erased. */
async function forgetInLayouts(store: Store): Promise<void> {
  const labels = await store.labels();
  const names = new Set(labels.ofKind("measure").map((m) => m.name));
  for (const l of labels.all) {
    const { layout, ...card } = l.card;
    const kept = layout && only(layout, names);
    if (layout && !isDeepStrictEqual(kept, layout)) await store.db.all("UPDATE label SET card = ?::jsonb WHERE id = ?", JSON.stringify(kept ? { ...card, layout: kept } : card), l.id);
  }
}
