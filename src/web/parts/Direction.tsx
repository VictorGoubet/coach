import type { Direction as Found, GoalResult, Result, Way } from "../../server/progress/direction.ts";
import { capital, measureName, spoken, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Icon } from "../ui/Icon.tsx";

const ARROW: Record<Way, string> = { 1: "↗", 0: "→", [-1]: "↘" };

/** What fits next to the calendar. The rest opens. */
const GLANCE = 3;

const keyOf = (r: Result) => (r.kind === "strength" ? r.kind : `${r.name}${r.subject}`);

function Line({ result: r }: { result: Result }) {
  const say = (value: number) => (r.kind === "measure" ? spoken({ name: r.name, value, unit: r.unit }) : "");
  return (
    <div>
      <dt>{r.kind === "strength" ? t.direction.strength : measureName(r, true)}<small>{r.kind === "strength" ? t.direction.exercises(r.up.length, r.up.length + r.flat.length + r.down.length) : r.reached ? t.direction.reached : r.from === r.to ? say(r.to) : t.direction.moved(say(r.from), say(r.to))}{r.guessed && ` · ${t.direction.guessed}`}</small></dt>
      <dd className={`way${r.way}`}><span aria-hidden="true">{ARROW[r.way]}</span> {t.direction.ways[r.way]}</dd>
    </div>
  );
}

/** One result is said on the line of its goal, several under it. */
function Goal({ goal: { title, way, results, followed } }: { goal: GoalResult }) {
  return (
    <>
      <div className="goal">
        <dt>{title}{way === null && <small>{followed.length ? t.direction.too_few : t.direction.not_measured}</small>}</dt>
        <dd className={way === null ? "" : `way${way}`}>{way === null ? "?" : <><span aria-hidden="true">{ARROW[way]}</span> {t.direction.ways[way]}</>}</dd>
      </div>
      {results.map((r) => <Line key={keyOf(r)} result={r} />)}
    </>
  );
}

/** Are they getting closer to their goal: the answer first, what it rests on one tap away. */
export function Direction() {
  const { data } = useApi<Found | null>("direction");
  if (!data) return null;
  const { verdict, position, work, results, goals, beside, unsure } = data;
  const said = t.direction.verdicts[verdict];
  const done = work && (work.basis === "plan" ? t.direction.planned(work.done, work.expected) : t.direction.usual(work.done, work.expected));
  const glance = goals.length ? goals.map((g) => ({ name: g.title, way: g.way })) : results.map((r) => ({ name: r.kind === "strength" ? t.direction.strength : measureName(r, true), way: r.way }));
  return (
    <details className="direction">
      <summary>
        <b>{said.title}</b>
        {verdict !== "paused" && verdict !== "unsure" && <span className="gauge" aria-hidden="true"><i /><i /><i /><em style={{ left: `${Math.min(98, Math.max(2, (position + 1) * 50))}%` }} /></span>}
        <Icon name="next" />
        <span className="glance">
          <span className="note">{said.text}</span>
          {done && <span><b>{t.direction.work}</b><span>{done}</span></span>}
          {glance.slice(0, GLANCE).map(({ name, way }) => <span key={name}><b>{name}</b><span className={`way${way}`}>{way === null ? t.direction.no_figure : <><span aria-hidden="true">{ARROW[way]}</span> {t.direction.ways[way]}</>}</span></span>)}
        </span>
      </summary>
      <p>{goals[0] && <span className="note">{t.direction.toward(goals[0].title)}</span>}{said.text}</p>
      <dl>
        {work && <div><dt>{t.direction.work}<small>{t.direction.over(4)}</small></dt><dd>{done}{work.supposed > 0 && <small>{t.direction.supposed(work.supposed)}</small>}{work.dropped > 0 && <small>{t.direction.dropped(work.dropped)}</small>}</dd></div>}
        {goals.length ? goals.map((g) => <Goal key={g.title} goal={g} />) : results.map((r) => <Line key={keyOf(r)} result={r} />)}
        {beside.length > 0 && <div className="beside"><dt><small>{t.direction.beside}</small></dt></div>}
        {beside.map((r) => <Line key={keyOf(r)} result={r} />)}
        {unsure.length > 0 && <div><dt>{[...results, ...beside, ...goals.flatMap((g) => g.results)].some((r) => r.kind === "strength") ? t.direction.unsure_others : t.direction.strength}<small>{unsure.slice(0, 4).join(", ")}</small></dt><dd>{t.direction.unsure}</dd></div>}
      </dl>
      {unsure.length > 0 ? <p className="note">{t.direction.unsure_note}</p> : !results.length && !beside.length && <p className="note">{capital(t.direction.nothing)}</p>}
    </details>
  );
}
