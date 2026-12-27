import { type CSSProperties, useEffect, useState } from "react";
import type { Axis, Part, PartKey, Place, Profile, Rank } from "../../server/progress/profile.ts";
import { amount, api, shortDay, spoken, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { COLORS, Emblem, Mark } from "../ui/Emblem.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert, Waiting } from "../ui/State.tsx";

const colors = (grade: number) => ({ "--from": COLORS[grade]![0], "--to": COLORS[grade]![1] }) as CSSProperties;
const STEPS = 3;
/** Being ahead of most is worth saying, being behind is not. */
const AHEAD = 50;
export const placed = ({ grade, tier }: Place) => t.me.tier(t.me.grades[grade]!.name, tier);
export const topShare = ({ ahead }: Pick<Part, "ahead">) => (ahead >= AHEAD ? 100 - ahead : null);
const ROMAN = ["I", "II", "III"];
/** The three divisions of a rank: those passed, and the one they are in. */
const Tiers = ({ tier }: { tier: number }) => <span className="tiers" aria-hidden="true">{ROMAN.map((n, i) => <i key={n} className={i < tier ? "on" : i === tier ? "here" : undefined}>{n}</i>)}</span>;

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
          {x.ask[0] && <AllOut key={x.ask[0].moment} effort={x.ask[0]} onChange={onChange} />}
        </li>
      ))}
      {unknown.map((key) => <li key={key} className="unknown"><b>{t.me.made_of[key]}{hint(key)}</b><b>?</b>{helped === key && <p className="help"><b>{t.me.first_time}</b>{t.me.measure[key]}</p>}</li>)}
    </ul>
  );
}

/** One tap says whether what the journal holds was their best. If not, the next one takes its place. */
function AllOut({ effort: { moment, km, minutes, day }, onChange }: { effort: Part["ask"][number]; onChange: () => void }) {
  const [error, setError] = useState("");
  const say = (full: boolean) => api("save", { method: "POST", body: { moments: [{ id: moment, tags: { effort: [full ? "full" : "easy"] } }] } }).then(onChange, (e: Error) => setError(e.message));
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
  return (
    <section className="rank">
      <div className="grade" style={colors(grade)}>
        <Emblem grade={grade} />
        <p><strong>{t.me.grades[grade]!.name}</strong><Tiers tier={tier} /><span className="note">{!next ? t.me.top : next.missing > 0 && t.me.next(next.missing, placed(next))}</span></p>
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
          <section className="cosmos"><Pyramid rank={rank} /></section>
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

/** Half the width of the pyramid at each floor, from a top wide enough for its mark. */
const slope = (floor: number, floors: number) => `${9 + (41 * floor) / floors}%`;

/** One block for each rank, from the first light down to the clay. */
function Pyramid({ rank: { grade, tier, score, ladder } }: { rank: Rank }) {
  return (
    <ol className="pyramid" reversed>
      {ladder.map((from, i) => ({ from, i })).reverse().map(({ from, i }, floor) => (
        <li key={i} className={i > grade ? "ahead" : i === grade ? "here" : undefined} aria-current={i === grade || undefined} style={{ ...colors(i), "--top": slope(floor, ladder.length), "--bottom": slope(floor + 1, ladder.length) } as CSSProperties}>
          <span className="block"><i><Mark grade={i} /></i></span>
          <div>
            <b>{t.me.grades[i]!.name}</b>
            <p>{t.me.grades[i]!.line}</p>
            {i === grade ? <p><Tiers tier={tier} /><small>{t.me.points(score)}</small></p> : <p>{t.me.points(from)}</p>}
          </div>
        </li>
      ))}
    </ol>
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
