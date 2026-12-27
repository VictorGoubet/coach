import { inOrder } from "../data/db.ts";
import { type Label, measureId } from "../data/labels.ts";
import { UserError } from "../data/schemas.ts";
import { normal } from "../data/vocabulary.ts";
import { FIGURES } from "../training/names.ts";
import type { GoalInput, TargetInput } from "./grammar.ts";
import { type Write, add, erase, set } from "./history.ts";
import { known, measure, tell, thing } from "./names.ts";

interface TargetRow {
  id: number;
  goal: number | null;
  measure: number;
  of: number | null;
  low: number | null;
  high: number | null;
  better: "up" | "down" | null;
  per: "day" | "week" | "month" | null;
  by_day: string | null;
  start_day: string;
}
type Aimed = NonNullable<GoalInput["told_by"]>[number];

const targets = (w: Write) => w.db.all<TargetRow>("SELECT id, goal, measure, of, low, high, better, per, by_day, start_day FROM target ORDER BY id");

function bounds(name: string, value: number | null, max: number | null | undefined): { low: number | null; high: number | null } {
  if (typeof max === "number" && value !== null && max <= value) throw new UserError(`The target of "${name}" needs a max above its value.`);
  return { low: value, high: max ?? null };
}

/** What a target is about. A distance is always one of a sport: when they do several, which one has to be said. */
async function aimed(w: Write, name: string, of: string | undefined): Promise<[Label, Label | null]> {
  const m = await measure(w, name);
  if (of !== undefined || !m.card.apart) return [m, of === undefined ? null : await thing(w, of, "exercise")];
  const labels = await known(w);
  const sports = (await w.db.all<{ type: number }>("SELECT DISTINCT coalesce(m.type, r.type) AS type FROM value v LEFT JOIN moment m ON m.id = v.moment LEFT JOIN routine r ON r.id = v.routine WHERE v.measure = ? AND v.of IS NULL AND num_nonnulls(m.type, r.type) > 0", m.id)).map((x) => labels.get(x.type));
  if (sports.length !== 1) throw new UserError(`"${name}" is not the same thing from one sport to another: say which one in \`of\`${sports.length ? `. There are: ${sports.map((l) => l.name).join(", ")}` : ""}.`);
  return [m, sports[0]!];
}

/** Where a figure should get. Without a rhythm, it is the one of the goal it tells, when there is one. */
export async function saveTarget(w: Write, { measure: name, of, value, max, per = null, by }: TargetInput): Promise<void> {
  const [m, about] = await aimed(w, name, of);
  const old = (await targets(w)).filter((t) => t.measure === m.id && t.of === (about?.id ?? null));
  if (value === null) {
    for (const t of old) await (t.goal !== null && t.better ? set(w, "target", t.id, { low: null, high: null, by_day: null }) : erase(w, "target", t.id));
    return;
  }
  // One figure has one target: a rhythm takes the place of a line to cross, and the other way round.
  const one = old.find((t) => t.per === per) ?? old.find((t) => t.goal === null);
  const row = { ...bounds(name, value, max), per, by_day: by ?? null };
  if (one) await set(w, "target", one.id, row);
  else await add(w, "target", { ...row, measure: m.id, of: about?.id ?? null, start_day: w.today });
}

/** The whole list each time, the most important first. A goal keeps what is not said again. */
export async function saveGoals(w: Write, goals: GoalInput[]): Promise<void> {
  const old = await w.db.all<{ id: number; title: string }>("SELECT id, title FROM goal ORDER BY rank, id");
  const matched = goals.map(({ title }) => old.find((g) => normal(g.title) === normal(title))?.id);
  for (const g of old.filter((x) => !matched.includes(x.id))) {
    for (const t of (await targets(w)).filter((x) => x.goal === g.id)) await release(w, t);
    await erase(w, "goal", g.id);
    tell(w, "goals_removed", g.title);
  }
  await inOrder([...goals.entries()], async ([rank, { title, text, told_by }]) => {
    const same = matched[rank];
    const id = same ?? (await add(w, "goal", { rank, title, text: text ?? "" }));
    if (same !== undefined) await set(w, "goal", id, { rank, title, text });
    if (told_by) await told(w, { id, title }, told_by);
  });
}

/** A line to cross stands without the goal it told. A direction alone says nothing more. */
async function release(w: Write, t: TargetRow): Promise<void> {
  const twin = (await targets(w)).some((x) => x.goal === null && x.measure === t.measure && x.of === t.of && x.per === t.per);
  if (twin || (t.low === null && t.high === null)) await erase(w, "target", t.id);
  else await set(w, "target", t.id, { goal: null, better: null });
}

/** What tells whether a goal comes. A measure without a side to go to would say nothing. */
async function told(w: Write, goal: { id: number; title: string }, given: Aimed[]): Promise<void> {
  const kept = new Set<number>();
  for (const { measure: name, of, value, max, by, better } of given) {
    const [m, about] = await aimed(w, name, of);
    const all = (await targets(w)).filter((t) => t.per === null && measureId(t.measure, t.of) === measureId(m.id, about?.id ?? null));
    const one = all.find((t) => t.goal === goal.id) ?? all.find((t) => t.goal === null);
    const line = value === undefined ? { low: one?.low ?? null, high: one?.high ?? null, by_day: by === undefined ? (one?.by_day ?? null) : by } : { ...bounds(name, value, max), by_day: by ?? null };
    // More breath is always better, and so is more on the bar.
    const side = better ?? one?.better ?? (m.code === "vo2_max" || m.code === FIGURES.load.key ? "up" : null);
    if (side === null && line.low === null && line.high === null) throw new UserError(`Goal "${goal.title}": say where "${name}" should go, with \`better\`: "up" or "down". Only a target without \`per\` says it by itself.`);
    const row = { ...line, better: side, goal: goal.id };
    if (one) await set(w, "target", one.id, row);
    kept.add(one ? one.id : await add(w, "target", { ...row, measure: m.id, of: about?.id ?? null, start_day: w.today }));
  }
  for (const t of (await targets(w)).filter((x) => x.goal === goal.id && !kept.has(x.id))) await release(w, t);
}
