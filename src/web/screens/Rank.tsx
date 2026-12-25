import { type CSSProperties, useEffect } from "react";
import type { Axis, Part, Place, Profile, Rank } from "../../server/progress/profile.ts";
import { amount, spoken, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Icon } from "../ui/Icon.tsx";
import { Waiting } from "../ui/State.tsx";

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

const figure = ({ key, unit, value: now }: Part, value = now) => {
  const plain = spoken({ value, unit });
  return t.me.said[key]?.(plain) ?? plain;
};

/** What a line is made of, the most telling first, and how to know the rest. Staying power is only compared with people who ran a marathon. */
function Made({ parts = [], unknown }: Partial<Axis> & Pick<Axis, "unknown">) {
  return (
    <ul className="made">
      {parts.map((x) => (
        <li key={x.key}>
          <b>{t.me.made_of[x.key]}</b><b>{x.score}</b>
          <span className="note">{[figure(x), x.key !== "stamina" && topShare(x) !== null && t.me.top_share(topShare(x)!), x.rough && !(x.key in t.me.said) && t.me.rough].filter(Boolean).join(", ")}</span>
        </li>
      ))}
      {unknown.map((key) => <li key={key} className="unknown"><b>{t.me.made_of[key]}</b><b>?</b><span className="note">{t.me.measure[key]}</span></li>)}
    </ul>
  );
}

export function RankCard({ rank: { grade, tier, next, axes, unknown } }: { rank: Rank }) {
  const { letter, line } = t.me.grades[grade]!;
  return (
    <section className="rank">
      <div className="grade">
        <b className="letter" style={colors(grade)}>{letter}<Tiers tier={tier} /></b>
        <p><strong>{placed({ grade, tier })}</strong><span className="note">{!next ? t.me.top : next.missing ? t.me.next(next.missing, placed(next)) : line}</span></p>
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
              <Made {...a} />
            </details>
          </li>
        ))}
        {unknown.map((a) => (
          <li key={a.key}>
            <details>
              <summary className="quiet"><span>{t.me.axes[a.key]}</span><b>?</b><Icon name="next" /></summary>
              <Made unknown={a.unknown} />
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

function Pyramid({ rank: { grade, tier, score, ladder } }: { rank: Rank }) {
  const width = (floor: number) => `${(floor / ladder.length) * 50}%`;
  return (
    <ol className="pyramid" reversed>
      {ladder.map(({ from }, i) => ({ from, i, ...t.me.grades[i]! })).reverse().map(({ from, i, letter, name, line }, floor) => (
        <li key={i} className={i > grade ? "ahead" : undefined} aria-current={i === grade || undefined}>
          <i style={{ ...colors(i), "--top": width(floor), "--bottom": width(floor + 1) } as CSSProperties}>{letter}</i>
          <p>
            <b>{i === grade ? placed({ grade, tier }) : name}<small>{i === grade ? `${t.me.you} · ${t.me.points(score)}` : t.me.points(from)}</small></b>
            {line}
          </p>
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
