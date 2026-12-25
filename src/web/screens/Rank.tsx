import { type CSSProperties, useEffect, useRef, useState } from "react";
import type { Axis, Part, PartKey, Place, Profile, Rank } from "../../server/progress/profile.ts";
import { amount, api, shortDay, spoken, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Icon } from "../ui/Icon.tsx";
import { Alert, Waiting } from "../ui/State.tsx";

/** From the lowest to the highest, light then dark. */
export const COLORS: readonly (readonly [string, string])[] = [
  ["#a08a70", "#6f5b45"], ["#8c98a6", "#56616e"], ["#4fae7c", "#1f7350"], ["#4d94e6", "#2257a8"],
  ["#a56be0", "#6530a3"], ["#eda92f", "#b06a08"], ["#ff7a4d", "#c22e1a"], ["#ff7ab8", "#4b5bff"],
];
const colors = (grade: number) => ({ "--from": COLORS[grade]![0], "--to": COLORS[grade]![1] }) as CSSProperties;
const STEPS = 3;
/** Being ahead of most is worth saying, being behind is not. */
const AHEAD = 50;
export const placed = ({ grade, tier }: Place) => t.me.tier(t.me.grades[grade]!.name, tier);
export const topShare = ({ ahead }: Pick<Part, "ahead">) => (ahead >= AHEAD ? 100 - ahead : null);
/** The three tiers of a rank, those reached in full. */
const Tiers = ({ tier }: { tier: number }) => <span className="tiers">{[0, 1, 2].map((i) => <i key={i} className={i <= tier ? "on" : undefined} />)}</span>;

const figure = ({ key, unit, value: now, ask }: Part, value = now) => {
  const plain = value === now && ask.length ? t.me.at_least(spoken({ value, unit })) : spoken({ value, unit });
  return t.me.said[key]?.(plain) ?? plain;
};

/** What a line is made of, the most telling first, and how to know the rest. Staying power is only compared with people who ran a marathon. */
function Made({ parts = [], unknown, onChange }: Partial<Axis> & Pick<Axis, "unknown"> & { onChange: () => void }) {
  const [helped, setHelped] = useState<PartKey | null>(null);
  const hint = (key: PartKey) => <button className="hint" aria-label={`${t.me.recalibrate} : ${t.me.made_of[key]}`} aria-expanded={helped === key} onClick={() => setHelped(helped === key ? null : key)}><Icon name="help" /></button>;
  return (
    <ul className="made">
      {parts.map((x) => (
        <li key={x.key}>
          <b>{t.me.made_of[x.key]}{hint(x.key)}</b><b>{x.weight ? x.score : "–"}</b>
          <span className="note">{[figure(x), x.key !== "stamina" && topShare(x) !== null && t.me.top_share(topShare(x)!), !x.weight && t.me.no_norm, x.rough && (x.ask.length > 0 || !(x.key in t.me.said)) && t.me.rough].filter(Boolean).join(", ")}</span>
          {helped === x.key && <p className="help"><b>{t.me.recalibrate}</b>{t.me.measure[x.key]}</p>}
          {x.ask[0] && <AllOut key={x.ask[0].entry} effort={x.ask[0]} onChange={onChange} />}
        </li>
      ))}
      {unknown.map((key) => <li key={key} className="unknown"><b>{t.me.made_of[key]}{hint(key)}</b><b>?</b>{helped === key && <p className="help"><b>{t.me.first_time}</b>{t.me.measure[key]}</p>}</li>)}
    </ul>
  );
}

/** One tap says whether what the journal holds was their best. If not, the next one takes its place. */
function AllOut({ effort: { entry, km, minutes, day }, onChange }: { effort: Part["ask"][number]; onChange: () => void }) {
  const [error, setError] = useState("");
  const say = (full: boolean) => api("save", { method: "POST", body: { efforts: [{ entry_id: entry, full }] } }).then(onChange, (e: Error) => setError(e.message));
  return (
    <div className="ask">
      <p>{t.me.all_out(spoken({ value: km, unit: "km" }), spoken({ value: minutes, unit: "min" }), shortDay(day))}</p>
      <button onClick={() => say(true)}>{t.me.full}</button>
      <button onClick={() => say(false)}>{t.me.easy}</button>
      <Alert>{error}</Alert>
    </div>
  );
}

export function RankCard({ rank: { grade, tier, next, axes, unknown }, onChange }: { rank: Rank; onChange: () => void }) {
  const { letter, tiers } = t.me.grades[grade]!;
  return (
    <section className="rank">
      <div className="grade">
        <b className="letter" style={colors(grade)}>{letter}<Tiers tier={tier} /></b>
        <p><strong>{placed({ grade, tier })}</strong><span>{tiers[tier]}</span><span className="note">{!next ? t.me.top : next.missing > 0 && t.me.next(next.missing, placed(next))}</span></p>
        <a className="round" href="#rank" aria-label={t.me.what}><Icon name="help" /></a>
      </div>
      <ul>
        {axes.map((a) => (
          <li key={a.key}>
            <details>
              <summary>
                <span>{t.me.axes[a.key]}</span><b>{a.score}</b><Icon name="next" />
                <progress max={100} value={a.score} aria-label={t.me.axes[a.key]} />
              </summary>
              <Made {...a} onChange={onChange} />
            </details>
          </li>
        ))}
        {unknown.map((a) => (
          <li key={a.key}>
            <details>
              <summary className="quiet"><span>{t.me.axes[a.key]}</span><b>?</b><Icon name="next" /></summary>
              <Made unknown={a.unknown} onChange={onChange} />
            </details>
          </li>
        ))}
      </ul>
      <a className="wide" href="#share"><Icon name="share" />{t.me.share}</a>
    </section>
  );
}

/** Without a rank there is nothing to see here. */
export function useRanked() {
  const { data, error } = useApi<Profile>("profile");
  const unranked = data && !data.rank;
  useEffect(() => {
    if (unranked) location.replace("#me");
  }, [unranked]);
  return { data, error };
}

/** Every rank, from the top down, and what would bring the next one closer. */
export function Ranks() {
  const { data, error } = useRanked();
  const rank = data?.rank;
  return (
    <>
      <a className="back" href="#me"><Icon name="back" />{t.tabs.me}</a>
      <header><h1>{t.me.pyramid}</h1></header>
      <Waiting data={data} error={error} />
      {rank && (
        <>
          <section><Pyramid rank={rank} /></section>
          <Climb rank={rank} />
          <section>
            <h3>{t.me.how}</h3>
            <p className="note">{t.me.explain}</p>
          </section>
        </>
      )}
    </>
  );
}

const ROMAN = ["I", "II", "III"];
/** Half the width of the pyramid at each of its steps, from a flat top wide enough for a number. */
const slope = (step: number, steps: number) => `${10 + (40 * step) / steps}%`;

/** Three steps for each rank, the reached ones lit. A tap on a rank tells what its steps are called. */
function Pyramid({ rank: { grade, tier, score, ladder } }: { rank: Rank }) {
  const [seen, setSeen] = useState(grade);
  const saga = useRef<HTMLDivElement>(null);
  const see = (i: number) => {
    setSeen(i);
    requestAnimationFrame(() => saga.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  };
  const steps = ladder.length * ROMAN.length;
  const place = grade * ROMAN.length + tier;
  const { letter, name, line, tiers } = t.me.grades[seen]!;
  return (
    <>
      <ol className="pyramid" reversed>
        {ladder.map(([from], i) => ({ from: from!, i })).reverse().map(({ from, i }) => (
          <li key={i} className={i > grade ? "ahead" : undefined} aria-current={i === grade || undefined}>
            <button aria-pressed={i === seen} onClick={() => see(i)} style={colors(i)}>
              <span className="slabs" aria-hidden="true">
                {[2, 1, 0].map((n) => {
                  const step = i * ROMAN.length + n;
                  const floor = steps - 1 - step;
                  return <i key={n} className={step === place ? "here" : step < place ? "on" : undefined} style={{ "--top": slope(floor, steps), "--bottom": slope(floor + 1, steps) } as CSSProperties}>{ROMAN[n]}</i>;
                })}
              </span>
              <span><b>{t.me.grades[i]!.name}</b><small>{i === grade ? `${t.me.you} · ${t.me.points(score)}` : t.me.points(from)}</small></span>
            </button>
          </li>
        ))}
      </ol>
      <div ref={saga} className="saga" style={colors(seen)} aria-live="polite">
        <div><b className="letter">{letter}</b><p><strong>{name}</strong><span className="note">{line}</span></p></div>
        <ol>
          {tiers.map((title, n) => {
            const step = seen * ROMAN.length + n;
            return <li key={n} className={step === place ? "here" : step < place ? "on" : undefined}><i>{ROMAN[n]}</i><b>{title}</b><small>{step === place ? t.me.you : t.me.points(ladder[seen]![n]!)}</small></li>;
          })}
        </ol>
      </div>
    </>
  );
}

function Climb({ rank: { next, unproven, unknown, axes } }: { rank: Rank }) {
  if (!next) return null;
  const steps = axes.flatMap((a) => a.parts).filter((a) => a.step && a.step.points >= 0.5).sort((a, b) => b.step!.points - a.step!.points).slice(0, STEPS);
  return (
    <section>
      <h3>{t.me.next(next.missing, placed(next))}</h3>
      {unproven > 0 && <p className="note below">{t.me.unproven(unproven, unknown.map((a) => t.me.axes[a.key].toLowerCase()).join(", "))}</p>}
      {steps.length > 0 ? (
        <>
          <ul className="climb below">
            {steps.map((a) => (
              <li key={a.key}>
                <b>{t.me.made_of[a.key]}</b><b>{t.me.gain(a.step!.points, amount(a.step!.points))}</b>
                <span>{`${figure(a)} → ${figure(a, a.step!.value)}`}</span>
                <span className="note">{t.me.todo[a.key]}</span>
              </li>
            ))}
          </ul>
          <p className="note">{t.me.plan}</p>
        </>
      ) : <p className="note below">{t.me.nothing}</p>}
    </section>
  );
}
