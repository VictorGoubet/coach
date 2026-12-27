import { LANGUAGES } from "../src/languages/index.ts";
import { convert } from "../src/server/before/convert.ts";
import { minutesOf } from "../src/server/before/program.ts";
import { refOf } from "../src/server/data/labels.ts";
import type { Author } from "../src/server/data/model.ts";
import type { Store } from "../src/server/data/store.ts";
import { codeOf, isMeal, normal } from "../src/server/data/vocabulary.ts";
import { putDay } from "../src/server/memory/figures.ts";
import { forget as reallyForget } from "../src/server/memory/forget.ts";
import type { SaveInput } from "../src/server/memory/grammar.ts";
import { begin, close } from "../src/server/memory/history.ts";
import { morningOf } from "../src/server/memory/morning.ts";
import { save as real } from "../src/server/memory/save.ts";
import { kindOf, same } from "../src/server/training/names.ts";
import type { Label } from "../src/server/before/fresh.ts";
import type { Copy } from "../src/server/before/read.ts";
import type { Row, Rows, Table } from "../src/server/data/load.ts";

/** The Wednesday every copy of these tests was made. */
export const TODAY = "2027-01-06";
const AT = "2027-01-01T08:00:00.000Z";

const EMPTY: Record<string, Row> = {
  person: { id: 1, name: "Léa", timezone: "Europe/Paris", language: "fr", goals: [] },
  message: { session: "s", source: "person", state: "handled", at: AT, text: "" },
  planned: { type: "", time: null, content: "", silence: "done", said: null, exercises: [], why: "", choices: [], chosen: null, aim: null, duration: null, instead_of: null },
  entry: { type: "", title: "", end_day: null, time: null, text: "", data: {}, estimated: false, planned_id: null, replaced_by: null, uid: null, created_at: AT, auto: null },
  measure: { subject: null, unit: "", description: "", aliases: [], daily: "sum", domain: null, part: null },
  measure_value: { entry_id: null, planned_id: null, low: null, high: null, series: null, guessed: null },
  target: { max: null, per: null, by_day: null, start_day: TODAY },
  document: { load: "session", active: true, from_day: null, to_day: null, review_on: null, to_rewrite: false },
  document_version: { author: "coach", at: AT },
  photo: { mime: "image/jpeg", caption: "", entry_id: null, created_at: AT },
  event: { type: "", end_day: null, effect: "none", feeling: null, note: "", ask_on: null, ask: "", pain: null, about: null },
  trait: { topic: "", author: "coach", at: AT, about: null },
  morning: { at: AT, text: "", idea: "", undone: false },
  program: { why: "", at: AT },
};

/** A copy made before 2.0, from the few things a test is about. */
export function copyOf({ person = {}, ...rows }: { person?: Row } & Record<string, Row | Row[]>): Copy {
  const copy: Copy = { person: [{ ...EMPTY.person, ...person }] };
  for (const [table, all] of Object.entries(rows)) copy[table] = (all as Row[]).map((row, i) => ({ ...(["message_link", "target", "source_seen", "layout"].includes(table) ? {} : { id: i + 1 }), ...EMPTY[table], ...row }));
  for (const m of copy.message ?? []) m.uid ??= `m${m.id}`;
  return copy;
}

export interface Seen {
  rows: Rows;
  report: ReturnType<typeof convert>["report"];
  wrong: string[];
  all: (table: Table, where?: Row) => Row[];
  one: (table: Table, where?: Row) => Row;
  label: (kind: string, name: string) => Label;
  /** Figures in words: "distance / course à pied = 10". */
  figures: (where?: Row) => string[];
}

/** The same copy, converted, with what reads it easily. */
export function converted(copy: Copy, today = TODAY): Seen {
  const { rows, report, wrong } = convert(copy, today);
  const all: Seen["all"] = (table, where = {}) => rows[table].filter((r) => Object.entries(where).every(([k, v]) => r[k] === v));
  const one: Seen["one"] = (table, where) => {
    const found = all(table, where);
    if (found.length !== 1) throw new Error(`${found.length} rows of ${table}: ${JSON.stringify(found)}`);
    return found[0]!;
  };
  const name = (id: unknown) => rows.label.find((l) => l.id === id)?.name;
  return {
    rows, report, wrong, all, one,
    label: (kind, n) => one("label", { kind, name: n }) as unknown as Label,
    figures: (where) => all("value", where).map((v) => `${name(v.measure)}${v.of ? ` / ${name(v.of)}` : ""} = ${v.value}${v.low === null ? "" : ` [${v.low}, ${v.high}]`}`),
  };
}

/** Takes the way of writing of before 2.0, for the tests that still speak it, and answers with the names of then. */
type Before = Record<string, any>;
const given = (o: Before) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const lines = (...all: (string | null | undefined)[]) => all.filter(Boolean).join("\n");
const unpack = (v: unknown) => { try { return typeof v === "string" && /^\s*[[{]/.test(v) ? JSON.parse(v) : v; } catch { throw new Error("Invalid request"); } };

export async function save(store: Store, before: Before, author: Author = "coach"): Promise<any> {
  const s: Before = Object.fromEntries(Object.entries(before).map(([k, v]) => [k, unpack(v)]));
  const labels = await store.labels();
  const person = await store.person();
  const { pain } = LANGUAGES[(s.person?.language ?? person.language) as "fr"];
  const w: Before = { messages: s.messages, nothing: s.nothing, person: s.person, labels: [], moments: [], notes: [], routines: [], targets: [], photos: [] };
  const amount = (m: Before, estimated = false) => (m.low !== undefined && m.high !== undefined ? [m.low, m.high] : estimated ? [m.value, m.value] : m.value);
  const units = new Map<string, string>((s.measures ?? []).map((m: Before) => [`${normal(m.name)}/${normal(m.subject ?? "")}`, m.unit]));
  const things = new Map<string, string>();
  const kindOfThing = (name: string, measure: string, unit?: string) => {
    for (const kind of ["exercise", "activity", "muscle", "place", "dish"] as const) if (labels.find(kind, name)) return kind;
    const code = codeOf("measure", measure) ?? "";
    if (["repetitions", "reps", "series", "sets"].includes(normal(measure))) return "exercise";
    return kindOf(name).startsWith("muscle_") ? "muscle" : code.startsWith("exercise_") || (unit ?? units.get(`${normal(measure)}/${normal(name)}`) ?? labels.find("measure", measure)?.unit) === "kg" ? "exercise" : "activity";
  };
  const thing = (name: string, measure: string, unit?: string) => {
    if (things.has(normal(name))) return;
    const kind = kindOfThing(name, measure, unit);
    things.set(normal(name), kind);
    if (!labels.find(kind, name)) w.labels.push({ kind, name });
  };
  for (const m of s.measures ?? []) {
    w.labels.push(given({ kind: "measure", name: m.name, unit: m.unit, daily: m.daily, also: m.subject ? undefined : m.aliases, area: normal(m.domain ?? "") === "nutrition" ? "food" : m.domain === "body" ? "body" : m.domain === undefined ? undefined : null, card: m.description ? { description: m.description } : undefined }));
    if (m.subject) { thing(m.subject, m.name, m.unit); if (m.aliases) w.labels.push({ kind: kindOfThing(m.subject, m.name, m.unit), name: m.subject, also: m.aliases }); }
  }
  for (const { from, into } of s.merge_measures ?? []) {
    const [a, b] = [refOf(String(from)), refOf(String(into))];
    if (a.measure !== b.measure) w.labels.push({ kind: "measure", name: labels.get(b.measure).name, merge: [labels.get(a.measure).name] });
    if (a.of !== b.of && a.of && b.of) w.labels.push({ kind: labels.get(b.of).kind, name: labels.get(b.of).name, merge: [labels.get(a.of).name] });
  }
  for (const { name, also, muscles, rename, remove, ...card } of s.exercise_cards ?? []) w.labels.push(given({ kind: "exercise", name, also, in: muscles && { muscle: muscles }, card: Object.keys(card).length ? card : undefined, rename, remove }));
  for (const { name, also, measures, rename, remove, ...card } of s.dishes ?? []) w.labels.push(given({ kind: "dish", name, also, card: Object.keys(card).length ? card : undefined, figures: measures && Object.fromEntries(measures.map((m: Before) => [m.name, amount(m)])), rename, remove }));

  const told = (measures: Before[], type: string, estimated = false) => {
    const [figures, of] = [{} as Before, {} as Before];
    for (const m of measures) {
      if (!m.subject || normal(m.subject) === normal(type)) { figures[m.name] = amount(m, estimated); continue; }
      thing(m.subject, m.name, m.unit);
      if (m.group === undefined) (of[m.subject] ??= {})[m.name] = amount(m, estimated);
      else { const all = (of[m.subject] ??= []); (all[m.group - 1] ??= {})[m.name] = amount(m, estimated); }
    }
    for (const [name, all] of Object.entries(of)) if (Array.isArray(all)) of[name] = all.filter(Boolean);
    return { ...(Object.keys(figures).length ? { figures } : {}), ...(Object.keys(of).length ? { of } : {}) } as { figures?: Before; of?: Before };
  };
  const minutes = (duration: string | null | undefined) => { const m = duration ? minutesOf(duration) : null; return m ? { duration: m[0] === m[1] ? m[0] : m } : {}; };
  const change = ({ was, is, after }: Before, list: { name: string }[] = []) =>
    is === null ? { [was]: null } : was === undefined ? { [is.name]: { ...omit(is, "name"), ...(after ? { after } : is.sets === undefined && is.reps === undefined && list.length ? { after: list.at(-1)!.name } : {}) } } : is.name && !same(is.name, was) ? { [is.name]: { instead_of: was, ...omit(is, "name") } } : { [was]: omit(is, "name") };
  const agreed = await store.agreedSessions();
  const session = (title: string | undefined) => agreed.find((x) => title !== undefined && normal(x.title) === normal(title)) ?? (s.program?.sessions ?? []).find((x: Before) => title !== undefined && normal(x.title) === normal(title));
  const old = async (id: number) => (await store.db.get<{ title: string | null; name: string; kind: string }>("SELECT m.title, coalesce(m.title, r.title, l.name) AS name, l.kind FROM moment m JOIN label l ON l.id = m.type LEFT JOIN routine r ON r.id = m.routine WHERE m.id = ?", id));

  const parts: { key: "events" | "entries" | "planned"; count: number }[] = [];
  for (const e of s.events ?? []) {
    const { id, title, type, start, end, effect, feeling, pain: hurt, note, ask_on, ask, about, remove } = e;
    if (remove) { w.moments.push({ id, remove }); parts.push({ key: "events", count: 0 }); continue; }
    const place = hurt && (hurt.place ?? (id && (await store.events()).find((x) => x.id === id)?.pain?.place));
    const side = hurt && (hurt.side ?? (id && (await store.events()).find((x) => x.id === id)?.pain?.side));
    const where = place && lines(place, side && pain.sides[side as "left"]).replace("\n", " ");
    const tags = { ...(feeling === undefined ? {} : { feeling: feeling ? [feeling] : [] }), ...(about === undefined ? {} : { topic: about === "both" ? ["sport", "nutrition"] : [about] }), ...(where && hurt.level === undefined ? { place: [where] } : {}) };
    w.moments.push(given({ id, title, event: id && type === undefined ? undefined : type || "other", start, end, effect: effect === "none" ? null : effect, text: note, back_on: ask_on, ask, day: hurt?.level === undefined ? undefined : hurt.day, tags: Object.keys(tags).length ? tags : undefined, of: hurt?.level === undefined ? undefined : { [where]: { pain: hurt.level } } }));
    parts.push({ key: "events", count: 1 });
  }
  const written: Before[] = [];
  for (const e of s.entries ?? []) {
    const id = e.planned_id ?? e.replaces;
    const there = id === undefined || id === null ? undefined : await old(id);
    const { figures, of = {} } = told(e.measures ?? [], e.type, e.estimated);
    const codes = Object.keys(figures ?? {}).map((n) => codeOf("measure", n));
    const known = (["meal", "activity", "log"] as const).find((k) => labels.find(k, e.type));
    const sport = (s.program?.sessions ?? []).some((x: Before) => normal(x.type ?? "") === normal(e.type)) || (e.measures ?? []).some((m: Before) => m.group !== undefined);
    const kind = e.kind ?? (isMeal({ type: e.type }) || e.dishes ? "meal" : (known ?? (sport || e.planned_id || e.as_planned || codes.includes("duration") || codes.includes("distance") ? "activity" : "log")));
    for (const d of e.dishes ?? []) of[d.name] = { portions: d.portions ?? 1 };
    for (const c of e.except ?? []) for (const [name, x] of Object.entries(change(c))) of[name] = x && Object.fromEntries(Object.entries(x).filter(([k]) => ["sets", "reps", "load", "gear", "instead_of"].includes(k)));
    const gone: Before = {};
    if (e.replaces && there) for (const v of await store.db.all<{ name: string; of: string | null }>("SELECT DISTINCT m.name, o.name AS of FROM value v JOIN label m ON m.id = v.measure LEFT JOIN label o ON o.id = v.of WHERE v.moment = ? AND v.trust IN ('told', 'estimated') AND m.code IS DISTINCT FROM 'exercise_sets' AND m.code IS DISTINCT FROM 'exercise_reps' AND m.code IS DISTINCT FROM 'exercise_load'", id)) if (v.of === null && !Object.keys(figures ?? {}).some((n) => labels.find("measure", n)?.name === v.name)) gone[v.name] = null;
    const other = there && normal(there.name) !== normal(e.title) && !e.replaces ? e.title : null;
    const moment = given({
      id: id ?? undefined, [kind]: there?.kind === kind && e.planned_id ? undefined : e.type || "other", title: there && !e.replaces ? undefined : e.title, text: other ? lines(other, e.text) : e.text ?? (e.replaces ? "" : undefined), status: "done",
      ...(e.end_day ? { start: e.day ?? (await store.today()), end: e.end_day } : { day: e.day }), time: e.time, figures: figures || Object.keys(gone).length ? { ...gone, ...figures } : undefined, of: Object.keys(of).length ? of : undefined, as_planned: e.as_planned,
      routine: id || kind !== "activity" ? undefined : e.as_planned && session(e.title) ? e.title : null, absorb: e.planned_id && e.replaces && e.planned_id !== e.replaces ? [e.replaces] : undefined,
    });
    w.moments.push(moment);
    written.push(moment);
    parts.push({ key: "entries", count: 1 });
  }
  for (const c of s.efforts ?? []) w.moments.push({ id: c.entry_id, tags: { effort: [c.full ? "full" : "easy"] } }), parts.push({ key: "entries", count: 0 });
  for (const { entry_id, was, is, sets, reps, load, gear, muscle } of s.exercises ?? []) {
    const name = is ?? was;
    if (muscle) w.labels.push({ kind: "exercise", name, in: { muscle: [muscle] } });
    const target = entry_id === undefined ? written[0]! : { id: entry_id };
    if (name === undefined) target.checked = true;
    else (target.of ??= {})[is === null ? was : name] = is === null ? null : given({ instead_of: was !== undefined && is !== undefined && !same(was, is) ? was : undefined, sets, exercise_reps: reps, load, gear });
    if (entry_id !== undefined) w.moments.push(target), parts.push({ key: "entries", count: 0 });
  }
  for (const p of s.planned ?? []) {
    const { id, ids, title, type, silence, said, start, end, time, duration, aim, content, exercises, measures, why, instead_of, choices, choose, repeat_weeks } = p;
    if (choose !== undefined) {
      const options = await store.db.all<{ id: number }>("SELECT id FROM moment WHERE one_of = ? ORDER BY id", id);
      if (!options[choose - 1]) throw new Error(`"${(await old(id))?.name}" has ${options.length} choices: ${(await store.plannedById([id]))[0]!.choices.map((c, i) => `${i + 1}, ${c.if}`).join("; ") || "none"}.`);
      w.moments.push({ id: options[choose - 1]!.id, choose: true });
      parts.push({ key: "planned", count: 1 });
      if (Object.keys(p).length === 2) continue;
    }
    const figures = { ...(measures ? told(measures, type ?? "").figures : {}), ...minutes(duration) };
    const before = id && measures ? Object.fromEntries((await store.plannedById([id]))[0]?.measures.map((m) => [m.name, null]) ?? []) : {};
    const kind = type === undefined && (id || ids) ? undefined : isMeal({ type: type ?? "", silence }) ? "meal" : ["note", "photo"].includes(normal(type ?? "")) ? "log" : "activity";
    const agreedTitle = instead_of ?? (session(title) ? title : undefined);
    w.moments.push(given({
      id, ids, ...(kind ? { [kind]: type || "other" } : {}), title, start, end, time, status: said === undefined ? (id || ids ? undefined : "planned") : { confirmed: "done", not_done: "missed", cancelled: "cancelled", null: "planned" }[String(said)], optional: silence === undefined ? undefined : silence === "optional",
      aim, how: content === "" ? null : content, steps: exercises, planned: Object.keys({ ...before, ...figures }).length ? { ...before, ...figures } : undefined, why, routine: kind === "meal" || kind === "log" ? undefined : agreedTitle ?? (id || ids || kind === undefined ? undefined : null), repeat_weeks,
      choices: choices && choices.map((c: Before) => given({ if: c.if, activity: c.rest ? "rest" : (type || "other"), title: c.title, how: c.content, steps: c.exercises, aim: c.aim, planned: c.measures || c.duration ? { ...(c.measures ? told(c.measures, type ?? "").figures : {}), ...minutes(c.duration) } : undefined })),
    }));
    parts.push({ key: "planned", count: ids?.length ?? repeat_weeks ?? 1 });
  }

  for (const d of s.documents ?? []) {
    const { id, kind, title, body, load, from, to, review_on, active, replace, purge_history, read_version } = d;
    if (kind === "goal" && active !== false && !s.goals && id === undefined) { w.goals = person.goals.length ? person.goals.map((g, i) => ({ title: g.title, ...(i ? {} : { text: body }) })) : [{ title, text: body }]; continue; }
    w.notes.push(given({ id, topic: kind, title, text: body, recall: load, from, to, back_on: review_on, ended: active === undefined ? undefined : !active, replace, purge_history, read: read_version }));
  }
  const documents = w.notes.length;
  for (const { name, value, topic, about, was } of s.traits ?? []) {
    const old = (await store.notes()).find((n) => normal(n.title) === normal(name) && !n.ended);
    w.notes.push(given({ topic: topic || undefined, title: name, ...(value === null ? { remove: true } : { text: value }), tags: about === undefined ? undefined : { topic: about === null ? [] : about === "both" ? ["sport", "nutrition"] : [about] }, read: was !== undefined && was === old?.text ? (old?.version ?? undefined) : undefined }));
  }
  for (const t of s.targets ?? []) { if (t.subject) thing(t.subject, t.name); w.targets.push(given({ measure: t.name, of: t.subject, value: t.value, max: t.max, per: t.per, by: t.by })); }
  if (s.goals) w.goals = s.goals.map((g: Before) => ({ title: g.title, told_by: [...(g.measures ?? []).map((m: Before) => (m.subject && thing(m.subject, m.name), given({ measure: m.name, of: m.subject, better: m.better }))), ...(g.strength ? [{ measure: "exercise_load", better: "up" }] : [])] }));
  for (const { type, spec } of s.layouts ?? []) w.labels.push({ kind: (["activity", "meal", "log", "event"] as const).find((k) => labels.find(k, type)) ?? (isMeal({ type }) ? "meal" : written.find((m) => normal(m.activity ?? "") === normal(type)) ? "activity" : written.find((m) => normal(m.log ?? "") === normal(type)) ? "log" : "activity"), name: type, card: { layout: spec } });
  for (const { id, caption, day, entry_id } of s.photos ?? []) w.photos.push(given({ id, caption, day, moment: entry_id }));

  const routine = ({ title, type, days, or_days, times, when, group, optional, aim, content, exercises, duration, ...rest }: Before, whole: boolean) => {
    const none = whole ? null : undefined;
    return given({ title, activity: type ?? (whole && !session(title) ? "other" : undefined) ?? (whole && !agreed.some((x) => normal(x.title) === normal(title)) ? "other" : undefined), days: days ?? none, or_days: or_days ?? none, times: times ?? none, when: when ?? none, group: group ?? none, optional: optional ?? (whole ? false : undefined), aim: aim ?? none, how: content ?? none, steps: exercises ?? none, figures: duration ? minutes(duration) : none, ...rest });
  };
  const ended: Before[] = [];
  if (s.program) {
    const { why, title, summary, from, to, phases, sessions, blocks, purge_history } = s.program;
    if (sessions !== undefined) {
      for (const x of sessions ?? []) w.routines.push(given({ ...routine(x, true), why, purge_history }));
      for (const x of agreed) if (!(sessions ?? []).some((y: Before) => normal(y.title) === normal(x.title))) ended.push({ title: x.title, ended: true, why });
      w.routines.push(...ended);
    }
    const note = (await store.notesOn("program")).findLast((n) => !n.ended);
    if (!note && !title) throw new Error("A program needs a title.");
    const [first, ...chapters] = (note?.text ?? "").split(/^(?=## )/m);
    const body = blocks === undefined ? chapters.join("").trim() : (blocks ?? []).map((b: Before) => `## ${b.title}\n${b.type === "text" ? b.body : b.type === "list" ? b.items.map((i: string) => `- ${i}`).join("\n") : [b.columns, ...b.rows].map((r: string[]) => r.join(" | ")).join("\n")}`).join("\n\n");
    if (title !== undefined || summary !== undefined || blocks !== undefined || from !== undefined || to !== undefined || purge_history) w.notes.push(given({ ...(note ? { id: note.id } : { topic: "program" }), title: title ?? note?.title, text: lines(summary === undefined ? first!.trim() : summary, body), from, to, purge_history }));
    for (const p of phases ?? []) w.moments.push(given({ event: "phase", title: p.title, start: p.from, end: p.to ?? null, text: p.text }));
  }
  for (const a of s.adjust ?? []) {
    if (a.planned_id !== undefined) { w.moments.push({ id: a.planned_id, steps: change(a, (await store.plannedById([a.planned_id]))[0]?.exercises) }); parts.push({ key: "planned", count: 0 }); continue; }
    const { title: rename, ...set } = a.set ?? {};
    w.routines.push(given({ ...routine({ title: a.session, ...set }, false), ...(a.set ? {} : { steps: change(a, session(a.session)?.exercises) }), rename, why: a.why, later_only: a.upcoming === false ? true : undefined }));
  }
  if (s.morning?.undo) return real(store, { undo: (await morningOf(store))?.save ?? 0 }, author);
  if (s.morning) { w.notes.push({ topic: "morning", text: s.morning.text }); if (s.morning.idea) w.notes.push({ topic: "idea", text: s.morning.idea }); }

  // A watch gives moments to sort, no longer messages: each goes with the entry of the same rank.
  const watched = (list: unknown[] = []) => list.filter((m) => typeof m === "string").map((m) => Number(String(m).slice(1)));
  for (const [i, id] of watched(s.messages).entries()) {
    const m = written[i]!;
    if (m.id !== undefined && m.id !== id) m.absorb = [...(m.absorb ?? []), id];
    else m.id = id;
    if (m.routine === null) delete m.routine;
  }
  for (const id of watched(s.nothing)) w.moments.push({ id, remove: true });
  for (const key of ["messages", "nothing"]) w[key] &&= w[key].filter((m: unknown) => typeof m === "number");

  const answer: Before = await real(store, w as SaveInput, author);
  for (const { day, domain, state } of s.coverage ?? []) if (normal(domain) === "nutrition") await store.write(async () => { const x = await begin(store, author); await putDay(x, "told", day, state === "complete" ? 100 : state === "partial" ? 50 : null); await close(x, null); });
  const ids: Before = { events: [], entries: [], planned: [] };
  const all = [...(answer.moments ?? [])];
  for (const { key, count } of parts) { const some = all.splice(0, Math.max(count, key === "events" && !count ? 1 : count || 1)); if (count) ids[key].push(...some); }
  const already = (s.planned ?? []).flatMap((p: Before, i: number) => (p.said === "confirmed" && p.id === undefined ? [ids.planned[i]] : []));
  if (already.length) await store.db.all(`UPDATE moment SET planned = true WHERE id IN (${already.join(", ")})`);
  const { moments: _, notes = [], sessions_during, planned_changed, noted_as_planned, ...rest } = answer;
  const adjusted = (s.adjust ?? []).flatMap((a: Before) => a.planned_id ?? []);
  return {
    ...rest, ...ids, documents: notes.slice(0, documents), views: [], ...(planned_changed || adjusted.length ? { planned_changed: [...new Set([...adjusted, ...(planned_changed ?? [])])] } : {}),
    ...(sessions_during ? { sessions_during: sessions_during.map(({ moment, ...x }: Before) => ({ planned: moment, ...x })) } : {}), ...(rest.pictures_chosen ? { pictures_chosen: Object.fromEntries(rest.pictures_chosen.map((p: Before) => [p.name, p.picture])) } : {}), ...(noted_as_planned ? { noted_as_planned: noted_as_planned.map(({ moment, ...x }: Before) => ({ entry_id: moment, ...x })) } : {}),
  };
}
/** What waits for the coach: words, and what a watch gave, by the number of its moment. */
export async function waiting(store: Store): Promise<{ id: number; text: string }[]> {
  const seen = (await store.unsorted()).map((x) => ({ id: `w${x.moment}` as unknown as number, text: x.text }));
  return [...(await store.pending()), ...seen];
}
const omit = (o: Before, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

export async function forget(store: Store, { entries = [], planned = [], events = [], documents = [], measures = [], ...same }: Before): Promise<any> {
  const labels = await store.labels();
  const { notes_to_rewrite, ...rest } = await reallyForget(store, {
    ...same, moments: [...new Set([...entries, ...planned, ...events])], notes: documents,
    labels: measures.map((id: string) => { const { measure, of } = refOf(String(id)); return { kind: "measure", name: labels.get(measure).name, ...(of === null ? {} : { of: labels.get(of).name }) }; }),
  });
  return { ...rest, documents_to_rewrite: notes_to_rewrite.map(({ id, topic, title }) => ({ id, kind: topic, title })), planned_to_settle: [] };
}
