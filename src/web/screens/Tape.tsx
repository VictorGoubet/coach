import { useMemo } from "react";
import type { Girth, GirthKey, Tape } from "../../server/progress/girths.ts";
import type { Profile } from "../../server/progress/profile.ts";
import { amount, capital, shortDay, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { type Shape, USUAL, portrait, shapeOf } from "../parts/Silhouette.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Waiting } from "../ui/State.tsx";

const CM = "cm";
const shared = (changes: Girth["last"][]) => [...Map.groupBy(changes.flatMap((x) => (x ? [x.day] : [])), (day) => day)].toSorted(([, a], [, b]) => b.length - a.length)[0]?.[0];
const signed = (n: number) => (n === 0 ? "=" : `${n > 0 ? "+" : "−"}${amount(Math.abs(n))}`);

/** Each girth, and how it moved. A change is a figure here, never good or bad. */
export function TapeCard({ tape: { girths, others } }: { tape: Tape }) {
  const known = girths.filter((g) => g.value !== null);
  /** The date most of them share is said once, on top. */
  const [last, first] = [shared(known.map((g) => g.last)), shared(known.map((g) => g.first))];
  const since = (change: Girth["last"], usual: string) => <td>{change && <>{signed(change.by)}{change.day !== usual && <small>{shortDay(change.day)}</small>}</>}</td>;
  return (
    <section className="tape">
      <header><h3>{t.me.tape.title}</h3><a className="round" href="#tape" aria-label={t.me.tape.where}><Icon name="help" /></a></header>
      {known.length < girths.length && <p className="note">{t.me.tape.invitation}</p>}
      {known.length > 0 && (
        <table>
          {last && <thead><tr><td /><th>{CM}</th><th>{t.me.tape.since(shortDay(last))}</th>{first && <th>{t.me.tape.since(shortDay(first))}</th>}</tr></thead>}
          <tbody>
            {known.map((g) => <tr key={g.key}><th>{capital(t.watch.measures[g.key])}</th><td><b>{amount(g.value!)}</b>{!last && <small> {CM}</small>}</td>{last && since(g.last, last)}{first && since(g.first, first)}</tr>)}
          </tbody>
        </table>
      )}
      {others.length > 0 && (
        <details>
          <summary>{t.me.tape.others}<Icon name="next" /></summary>
          <dl>{others.map((x) => <div key={x.name}><dt>{capital(x.name)}</dt><dd>{amount(x.value)} <small>{x.unit}</small></dd></div>)}</dl>
        </details>
      )}
    </section>
  );
}

/** Where each tape goes on the drawing, in units of height from the floor, then how far it reaches from the middle. */
const PLACES: Record<GirthKey, { y: number; x?: number; reach: number }> = {
  neck: { y: 0.862, reach: 0.037 }, shoulders: { y: 0.785, reach: 0.145 }, chest: { y: 0.745, reach: 0.1 }, waist: { y: 0.61, reach: 0.08 }, hips: { y: 0.515, reach: 0.1 },
  arm: { y: 0.71, x: 0.125, reach: 0.028 }, flexed_arm: { y: 0.71, x: -0.125, reach: 0.028 }, thigh: { y: 0.385, x: 0.05, reach: 0.046 }, calf: { y: 0.205, x: 0.052, reach: 0.036 },
};
const [LOW, HIGH, WIDE] = [-0.02, 1.02, 0.235];
const SOMEONE: Shape = { weight: 70, fat: 22, height: 172, sex: "male", lean: 1, parts: USUAL };

function Drawing({ shape }: { shape: Shape }) {
  const image = useMemo(() => portrait(shape, 900, 0)?.toDataURL(), [shape]);
  return (
    <svg className="places" viewBox={`${-WIDE} ${-HIGH} ${2 * WIDE} ${HIGH - LOW}`} role="img" aria-label={t.me.tape.drawing}>
      {image && <image href={image} x={-WIDE} y={-HIGH} width={2 * WIDE} height={HIGH - LOW} />}
      {(Object.keys(PLACES) as GirthKey[]).map((key, i) => {
        const { y, x = 0, reach } = PLACES[key];
        const side = x < 0 ? -1 : 1;
        return (
          <g key={key}>
            <path d={`M${x - reach} ${-y}Q${x} ${-y + 0.012} ${x + reach} ${-y}L${side * 0.2} ${-y}`} />
            <circle cx={side * 0.212} cy={-y} r="0.017" /><text x={side * 0.212} y={-y + 0.0075}>{i + 1}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** One way of measuring, the same for everyone: the figures are only worth comparing that way. */
export function TapeGuide() {
  const { data, error } = useApi<Profile>("profile");
  const shape = useMemo(() => data && (data.body ? shapeOf(data.body, data.person) : { ...SOMEONE, sex: data.person.sex ?? SOMEONE.sex }), [data]);
  return (
    <>
      <a className="back" href="#me"><Icon name="back" />{t.tabs.me}</a>
      <header><h1>{t.me.tape.where}</h1></header>
      <Waiting data={data} error={error} />
      {data?.tape && shape && (
        <section className="guide">
          <Drawing shape={shape} />
          <ol>{data.tape.girths.map(({ key }, i) => <li key={key}><i>{i + 1}</i><p><b>{capital(t.watch.measures[key])}</b><span className="note">{t.me.tape.places[key]}</span></p></li>)}</ol>
          <p>{t.me.tape.how}</p>
          <p className="note">{t.me.tape.tell}</p>
        </section>
      )}
    </>
  );
}
