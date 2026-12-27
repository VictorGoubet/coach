import { isDeepStrictEqual } from "node:util";
import type { WatchKey } from "../../languages/index.ts";
import type { Row } from "../data/load.ts";
import { doneOn } from "../data/moments.ts";
import { DETAILS, normal, undecided } from "../data/vocabulary.ts";
import { same } from "../training/names.ts";
import { weekStart } from "../time.ts";
import type { Fresh, Was } from "./fresh.ts";
import { type About, type Names, isMeal, ownMeasure } from "./names.ts";
import { type Routine, durationOf, howOf, placesOf, program, stepsOf } from "./program.ts";
import type { OldEntry, OldPlanned, OldValue } from "./read.ts";

export interface Journal {
  /** The moment each row of before became. */
  entry: Map<number, number>;
  planned: Map<number, number>;
}

const by = <T>(rows: T[], key: (row: T) => number | null) => Map.groupBy(rows, key);

/** What was planned and what was told of it make one moment, then come the watch and what was corrected since. */
export function journal(c: Fresh, names: Names): Journal {
  const { old, today } = c;
  const { inForce, phases } = program(c, names);
  const given = by(old.measure_value, (v) => v.entry_id);
  const expected = by(old.measure_value, (v) => v.planned_id);
  const entries = new Map(old.entry.map((e) => [e.id, e]));
  const live = old.entry.filter((e) => !e.replaced_by || !entries.has(e.replaced_by));
  const last = (e: OldEntry): OldEntry => (e.replaced_by && entries.has(e.replaced_by) ? last(entries.get(e.replaced_by)!) : e);
  const uids = new Map(old.entry.filter((e) => e.uid && e.auto !== "day").map((e) => [last(e).id, e.uid!]));
  const answers = by(live.filter((e) => e.planned_id && e.auto !== "day").toSorted((a, b) => a.day.localeCompare(b.day) || a.id - b.id), (e) => e.planned_id);
  const plans = new Map(old.planned.map((p) => [p.id, p]));
  const found: Journal = { entry: new Map(), planned: new Map() };

  /** The one entry that tells how a planned item went. What was missed only keeps a word on why. */
  const told = (p: OldPlanned) => {
    const [first] = answers.get(p.id) ?? [];
    return first && (p.said === "not_done" || p.said === "cancelled") && given.get(first.id)?.length ? undefined : first;
  };

  const refs = (v: OldValue): About => names.about.get(v.measure_id)!;
  /** The figures of one thing, as they are now said: of what, how sure, and once. */
  function figures(values: OldValue[], { type, gear = {}, trust, source = null }: { type?: number; gear?: Record<string, string> | undefined; trust: (v: OldValue) => string; source?: string | null }): { value: Row[]; tag: number[] } {
    const rows: Row[] = [];
    const tag: number[] = [];
    const whole = new Set(values.map(refs).filter((r) => r.of === null).map((r) => r.measure.id));
    const counted = new Map<number, number>();
    for (const v of values) {
      const r = refs(v);
      if (r.muscle) continue;
      if (r.measure.code === "all_out") {
        tag.push((v.value > 0 ? c.own("effort", "full") : c.own("effort", "easy")).id);
        continue;
      }
      if (r.part && r.measure.code === "exercise_sets") counted.set(r.part.id, (counted.get(r.part.id) ?? 0) + v.value);
      const machine = r.of?.kind === "exercise" ? Object.entries(gear).find(([n]) => [r.of!.name, ...r.of!.aliases].some((x) => same(x, n)))?.[1] : undefined;
      const of = machine ? names.exercise(r.of!.name, machine) : r.of;
      rows.push({
        measure: r.measure.id, of: of && of.id === type && !whole.has(r.measure.id) ? null : (of?.id ?? null), part: v.series, value: v.value * r.factor,
        low: v.low === null ? null : v.low * r.factor, high: v.high === null ? null : v.high * r.factor, trust: trust(v), source: trust(v) === "told" ? null : source,
      });
    }
    // Sets no exercise accounts for stay on their muscle.
    for (const v of values.filter((x) => refs(x).muscle)) {
      const muscle = refs(v).of!;
      const left = v.value - (counted.get(muscle.id) ?? 0);
      counted.set(muscle.id, Math.max(0, (counted.get(muscle.id) ?? 0) - v.value));
      if (left > 1e-6) rows.push({ measure: names.sets().id, of: muscle.id, part: null, value: left, low: null, high: null, trust: trust(v), source });
    }
    return { value: rows, tag };
  }
  const trustOf = (e: OldEntry) => (v: OldValue) => (v.guessed ? "guessed" : e.auto && !DETAILS.includes(refs(v).measure.code as WatchKey) ? "measured" : e.estimated ? "estimated" : e.uid && v.guessed === null ? "measured" : "told");
  const put = (owner: Row, { value, tag }: { value: Row[]; tag: number[] }) => {
    for (const v of value) c.add("value", { moment: null, routine: null, day: null, ...v, ...owner });
    for (const label of new Set(tag)) c.rows.tag.push({ label, moment: owner.moment, note: null });
  };

  /** An entry by itself: what it was, and its figures. */
  const alone = (e: OldEntry): { row: Row; value: Row[]; tag: number[]; type: ReturnType<Names["type"]> } => {
    const type = names.type(e.type, e);
    const end = e.end_day ?? e.day;
    return {
      type,
      row: { type: type.id, routine: null, title: e.title, start_day: e.day, end_day: end, done_on: end === e.day ? null : e.day, time: e.time, status: e.auto === "waiting" ? "unsorted" : "done", text: e.text },
      ...figures(given.get(e.id) ?? [], { type: type.id, gear: e.data.gear, trust: trustOf(e), source: uids.get(last(e).id) ?? null }),
    };
  };
  const dishes = (moment: number, e: OldEntry) => {
    for (const d of e.data.dishes ?? [])
      c.add("value", { moment, routine: null, day: null, measure: ownMeasure(c, "portions", c.words.labels.portions, { unit: "", daily: "sum", area: "food" }).measure.id, of: names.dish(d.name).id, part: null, value: d.portions, low: null, high: null, trust: "told", source: null });
  };

  const slots = placing(c, inForce, old.planned, told);
  function plan(p: OldPlanned): number {
    const e = told(p);
    const routine = inForce(p.instead_of ?? p.title, p.start_day);
    const agreed = routine?.session;
    const status = p.said === "not_done" ? "missed" : p.said === "cancelled" ? "cancelled" : e || p.said === "confirmed" ? "done" : "planned";
    const own = p.content !== "" || p.exercises.length > 0;
    const planned = names.type(p.type, { silence: p.silence });
    const done = e && names.type(e.type, e);
    const type = done?.kind === planned.kind ? done : planned;
    // The session of the program as it is, unless it says something else or holds something else.
    const asIs = agreed !== undefined && !p.instead_of && normal(p.title) === normal(agreed.title) && !(own && !p.exercises.length && agreed.exercises?.length);
    const follows = !asIs && agreed !== undefined && !p.instead_of && !undecided(p);
    const content = own ? p.content : follows ? (agreed.content ?? "") : "";
    const exercises = own ? p.exercises : follows ? (agreed.exercises ?? []) : [];
    const ahead = status === "planned" && p.end_day >= today;
    const { figure, words } = durationOf(c, names, p.duration);
    const lasts = figure && !ahead ? p.duration : words;
    const how = howOf(!asIs || (own && content !== (agreed.content ?? "")) ? content : lasts ? agreed.content : "", lasts);
    // What answers a session goes by its name: another title said something more.
    const text = e ? [!e.auto && normal(e.title) !== normal(p.title) && e.title, e.text].filter(Boolean).join("\n") : "";
    // It may have lasted longer than planned.
    const end_day = e?.end_day && e.end_day > p.end_day ? e.end_day : p.end_day;
    if (e?.end_day && e.end_day > e.day) c.leave("until when it lasted, on the page, for what was planned first");
    const moment = c.add("moment", {
      type: type.id, routine: routine?.id ?? null, slot: slots.get(p.id)?.slot ?? null, planned: true, title: asIs ? null : p.title, start_day: p.start_day, end_day,
      done_on: e ? doneOn({ start_day: p.start_day, end_day }, e.day) : null, time: e?.time ?? p.time, status, optional: p.silence === "optional",
      aim: p.aim ?? (follows || (asIs && !own && how) ? (agreed.aim ?? null) : null), how: how || null, text, why: p.why,
    });
    if (exercises.length && !(asIs && isDeepStrictEqual(exercises, agreed.exercises))) for (const step of stepsOf(names, exercises)) c.add("step", { routine: null, moment, ...step });
    // What another answer already gives is not expected again.
    const others = new Set((answers.get(p.id) ?? []).filter((x) => x !== e).flatMap((x) => (given.get(x.id) ?? []).map((v) => v.measure_id)));
    const mine = new Set((e ? (given.get(e.id) ?? []) : []).map((v) => v.measure_id));
    const wanted = (undecided(p) ? [] : (expected.get(p.id) ?? [])).filter((v) => mine.has(v.measure_id) || !others.has(v.measure_id));
    put({ moment }, figures(wanted, { type: type.id, trust: () => "planned" }));
    if (figure && ahead && !wanted.some((v) => refs(v).measure.id === figure.measure)) c.add("value", { ...figure, moment, routine: null, day: null, part: null, source: null });
    if (e) {
      put({ moment }, figures(given.get(e.id) ?? [], { type: type.id, gear: e.data.gear, trust: trustOf(e), source: uids.get(e.id) ?? null }));
      dishes(moment, e);
      found.entry.set(e.id, moment);
    }
    options(p, moment, routine, type.id);
    found.planned.set(p.id, moment);
    // Touched, or put on another day than the program says: it keeps its place when the program changes.
    const bare = asIs && slots.get(p.id)?.usual !== false && !own && status === "planned" && !p.aim && !p.duration && !p.why && !p.time && !p.choices.length && !expected.get(p.id)?.length;
    if (!bare && p.end_day >= weekStart(today)) c.log(c.save(`${today}T00:00:00.000Z`, "coach"), "moment", moment, null);
    return moment;
  }
  function options(p: OldPlanned, head: number, routine: Routine | undefined, type: number) {
    for (const [i, o] of p.choices.entries()) {
      const { figure, words } = durationOf(c, names, o.duration);
      const moment = c.add("moment", {
        planned: true, type: o.rest ? c.own("activity", "rest", { area: "sport" }).id : type, routine: routine?.id ?? null, title: o.title, start_day: p.start_day, end_day: p.end_day, time: p.time,
        status: p.chosen === null ? "planned" : p.chosen === i + 1 ? "done" : "cancelled", aim: o.aim ?? null, how: howOf(o.content, words) || null, one_of: head, condition: o.if,
      });
      for (const step of stepsOf(names, o.exercises ?? [])) c.add("step", { routine: null, moment, ...step });
      const values = (o.measures ?? []).flatMap((m): Row[] => {
        const r = names.find(m.name, m.subject);
        if (!r) return c.leave("a figure of a choice, of an unknown measure"), [];
        return [{ measure: r.measure.id, of: r.of?.id === type ? null : (r.of?.id ?? null), part: m.group ?? null, value: m.value * r.factor, low: m.low === undefined ? null : m.low * r.factor, high: m.high === undefined ? null : m.high * r.factor, trust: "planned", source: null }];
      });
      if (figure && !values.some((v) => v.measure === figure.measure)) values.push({ ...figure, part: null, source: null });
      put({ moment }, { value: values, tag: [] });
    }
  }

  // In the order they were told, so that a day reads as before.
  for (const e of live) {
    if (e.auto === "day") {
      put({ day: e.day }, figures(given.get(e.id) ?? [], { trust: trustOf(e), source: e.uid }));
      continue;
    }
    const p = e.planned_id ? plans.get(e.planned_id) : undefined;
    if (p && told(p) === e) plan(p);
    else {
      const { row, value, tag } = alone(e);
      const routine = p && inForce(p.instead_of ?? p.title, p.start_day);
      const moment = c.add("moment", { ...row, routine: routine?.id ?? null });
      put({ moment }, { value, tag });
      dishes(moment, e);
      found.entry.set(e.id, moment);
    }
  }
  for (const p of old.planned) if (!found.planned.has(p.id)) plan(p);
  for (const row of phases) c.add("moment", row);

  for (const e of old.entry) {
    if (last(e) === e) continue;
    const moment = found.entry.get(last(e).id);
    if (moment === undefined) continue;
    found.entry.set(e.id, moment);
    const { row, value, tag } = alone(e);
    const was: Was = { row, value, tag };
    c.log(c.save(entries.get(e.replaced_by!)!.created_at, "coach"), "moment", moment, was);
  }
  c.leave("the free data of an entry", old.entry.filter((e) => !e.uid && Object.keys(e.data).some((k) => !["gear", "checked", "dishes"].includes(k))).length);
  watch(c, found, entries, last);
  return found;
}

/** The sessions of this week and the next that already hold the place the program gives them. */
function placing(c: Fresh, inForce: (title: string, day: string) => Routine | undefined, planned: OldPlanned[], told: (p: OldPlanned) => OldEntry | undefined): Map<number, { slot: string; /** On the days the program gives. */ usual: boolean }> {
  const slots = new Map<number, { slot: string; usual: boolean }>();
  const monday = weekStart(c.today);
  const items = planned.filter((p) => p.start_day >= monday && !isMeal(p)).flatMap((p) => { const routine = inForce(p.instead_of ?? p.title, p.start_day); return routine && routine.to === null ? [{ p, routine }] : []; });
  for (const own of Map.groupBy(items, ({ p, routine }) => `${routine.root}/${weekStart(p.start_day)}`).values()) {
    const { routine, p: first } = own[0]!;
    const places = placesOf(routine, first.start_day).map((place, i) => ({ ...place, slot: `${routine.root}/${weekStart(first.start_day)}/${i}`, taken: false }));
    const left = own.map((x) => x.p);
    const fits = [
      (p: OldPlanned, place: { start: string; end: string }) => p.start_day === place.start && p.end_day === place.end,
      (p: OldPlanned, place: { start: string; end: string }) => told(p)?.day === place.start,
      () => true,
    ];
    for (const fit of fits)
      for (const p of [...left]) {
        const place = places.find((x) => !x.taken && fit(p, x));
        if (!place) continue;
        place.taken = true;
        slots.set(p.id, { slot: place.slot, usual: fit === fits[0] });
        left.splice(left.indexOf(p), 1);
      }
  }
  return slots;
}

/** What a watch gave: it comes once, and stays away when it was erased. */
function watch(c: Fresh, found: Journal, entries: Map<number, OldEntry>, last: (e: OldEntry) => OldEntry): void {
  const { old } = c;
  const messages = new Map(old.message.filter((m) => m.source === "watch").map((m) => [m.uid, m]));
  const links = Map.groupBy(old.message_link.filter((l) => l.kind === "entry"), (l) => l.message_id);
  const known = new Set<string>();
  const see = (uid: string, row: Row) => {
    if (!known.has(uid)) c.rows.seen.push({ uid, moment: null, sorted: true, text: "", data: {}, ...row });
    known.add(uid);
  };
  for (const e of old.entry) {
    if (!e.uid) continue;
    const message = messages.get(e.uid);
    const now = last(e);
    see(e.uid, {
      moment: e.auto === "day" && now === e ? null : (found.entry.get(now.id) ?? null), sorted: message ? message.state !== "pending" : e.auto !== "waiting",
      text: message?.text ?? e.text, data: { ...e.data, ...(now.data.checked ? { checked: true } : {}) },
    });
  }
  for (const [uid, m] of messages) {
    const entry = (links.get(m.id) ?? []).map((l) => entries.get(l.ref)).find((e) => e !== undefined);
    // Without a trace in the journal, one still to file simply comes again.
    if (m.state !== "pending" || entry) see(uid, { moment: entry ? (found.entry.get(last(entry).id) ?? null) : null, sorted: m.state !== "pending", text: m.text });
  }
  for (const { uid } of old.source_seen) if (messages.get(uid)?.state !== "pending") see(uid, {});
}
