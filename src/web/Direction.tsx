import type { Direction as Found, Result, Way } from "../server/direction.ts";
import { capital, measureName, spoken, useApi } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";

const ARROW: Record<Way, string> = { 1: "↗", 0: "→", [-1]: "↘" };

function Line({ result: r }: { result: Result }) {
  const say = (value: number) => (r.kind === "measure" ? spoken({ name: r.name, value, unit: r.unit }) : "");
  return (
    <div>
      <dt>{r.kind === "strength" ? t.direction.strength : measureName(r, true)}<small>{r.kind === "strength" ? t.direction.exercises(r.up.length, r.up.length + r.flat.length + r.down.length) : r.reached ? t.direction.reached : r.from === r.to ? say(r.to) : t.direction.moved(say(r.from), say(r.to))}{r.guessed && ` · ${t.direction.guessed}`}</small></dt>
      <dd className={`way${r.way}`}><span aria-hidden="true">{ARROW[r.way]}</span> {t.direction.ways[r.way]}</dd>
    </div>
  );
}

/** Are they getting closer to their goal: the answer first, what it rests on one tap away. */
export function Direction() {
  const { data } = useApi<Found | null>("direction");
  if (!data) return null;
  const { verdict, position, work, results, unsure } = data;
  const said = t.direction.verdicts[verdict];
  return (
    <details className={`direction ${verdict}`}>
      <summary>
        <span className="note">{t.direction.title}<Icon name="next" /></span>
        <b>{said.title}</b>
        {verdict !== "paused" && verdict !== "unsure" && <span className="gauge" aria-hidden="true"><i /><i /><i /><em style={{ left: `${Math.min(98, Math.max(2, (position + 1) * 50))}%` }} /></span>}
      </summary>
      <p>{said.text}</p>
      <dl>
        {work && <div><dt>{t.direction.work}<small>{t.direction.over(4)}</small></dt><dd>{work.basis === "plan" ? t.direction.planned(work.done, work.expected) : t.direction.usual(work.done, work.expected)}{work.supposed > 0 && <small>{t.direction.supposed(work.supposed)}</small>}</dd></div>}
        {results.map((r) => <Line key={r.kind === "strength" ? r.kind : `${r.name}${r.subject}`} result={r} />)}
        {unsure.length > 0 && <div><dt>{results.some((r) => r.kind === "strength") ? t.direction.unsure_others : t.direction.strength}<small>{unsure.slice(0, 4).join(", ")}</small></dt><dd>{t.direction.unsure}</dd></div>}
      </dl>
      <p className="note">{unsure.length ? t.direction.unsure_note : results.length ? t.direction.basis(8) : capital(t.direction.nothing)}</p>
    </details>
  );
}
