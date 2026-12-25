import { type CSSProperties, useEffect } from "react";
import type { Axis, Profile, Rank } from "../server/profile.ts";
import { amount, spoken, useApi } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";

/** From the lowest to the highest, light then dark. */
export const COLORS: readonly (readonly [string, string])[] = [
  ["#a08a70", "#6f5b45"], ["#8c98a6", "#56616e"], ["#4fae7c", "#1f7350"], ["#4d94e6", "#2257a8"], ["#a56be0", "#6530a3"],
  ["#eda92f", "#b06a08"], ["#ff7a4d", "#c22e1a"], ["#ff7ab8", "#4b5bff"], ["#6b6385", "#1b162b"], ["#ffe9a8", "#c99a2e"],
];
const colors = (grade: number) => ({ "--from": COLORS[grade]![0], "--to": COLORS[grade]![1] }) as CSSProperties;
const STEPS = 3;

const figure = (a: Axis, value = a.value) => (a.unit.startsWith("/") ? `${amount(value)}${a.unit}` : spoken({ value, unit: a.unit }));

export function RankCard({ rank: { grade, missing, axes } }: { rank: Rank }) {
  const { letter, name } = t.me.grades[grade]!;
  const next = t.me.grades[grade + 1];
  return (
    <section className="rank">
      <div className="grade">
        <b className="letter" style={colors(grade)}>{letter}</b>
        <p><strong>{name}</strong><span className="note">{!next ? t.me.top : missing ? t.me.next(missing, next.name) : t.me.grades[grade]!.line}</span></p>
        <a className="round" href="#rank" aria-label={t.me.what}><Icon name="help" /></a>
      </div>
      <ul>
        {axes.map((a) => (
          <li key={a.key}>
            <span>{t.me.axes[a.key]}</span>
            <small>{[figure(a), a.rough && t.me.rough].filter(Boolean).join(", ")}</small>
            <progress max={100} value={a.score} aria-label={t.me.axes[a.key]} />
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
      {error && <p className="alert">{error}</p>}
      {!data && !error && <p className="empty">{t.loading}</p>}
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

function Pyramid({ rank: { grade, score, ladder } }: { rank: Rank }) {
  const width = (floor: number) => `${(floor / ladder.length) * 50}%`;
  return (
    <ol className="pyramid" reversed>
      {ladder.map(({ from }, i) => ({ from, i, ...t.me.grades[i]! })).reverse().map(({ from, i, letter, name, line }, floor) => (
        <li key={i} className={i > grade ? "ahead" : undefined} aria-current={i === grade || undefined}>
          <i style={{ ...colors(i), "--top": width(floor), "--bottom": width(floor + 1) } as CSSProperties}>{letter}</i>
          <p>
            <b>{name}<small>{i === grade ? `${t.me.you} · ${t.me.points(score)}` : t.me.points(from)}</small></b>
            {line}
          </p>
        </li>
      ))}
    </ol>
  );
}

function Climb({ rank: { grade, missing, unproven, unknown, axes } }: { rank: Rank }) {
  const next = t.me.grades[grade + 1];
  if (!next) return null;
  const steps = axes.filter((a) => a.step && a.step.points >= 0.5).sort((a, b) => b.step!.points - a.step!.points).slice(0, STEPS);
  return (
    <section>
      <h3>{t.me.next(missing ?? 0, next.name)}</h3>
      {unproven > 0 && <p className="note below">{t.me.unproven(unproven, unknown.map((key) => t.me.axes[key].toLowerCase()).join(", "))}</p>}
      {steps.length > 0 ? (
        <>
          <ul className="climb below">
            {steps.map((a) => (
              <li key={a.key}>
                <b>{t.me.axes[a.key]}</b><b>{t.me.gain(a.step!.points, amount(a.step!.points))}</b>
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
