import { useState } from "react";
import type { Body, Profile, Rank } from "../server/profile.ts";
import { amount, spoken, useApi } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { Correctable } from "./Known.tsx";
import { t } from "./language.ts";
import { LatestPhotos } from "./Photos.tsx";
import { AboutYou } from "./Settings.tsx";
import { type Shape, Silhouette, bellyOf } from "./Silhouette.tsx";

export function Me() {
  const { data, error, reload } = useApi<Profile>("profile");
  const asked = data?.missing.filter((m) => m !== "weight") ?? [];
  return (
    <>
      <header className="with-action">
        <h1>{t.tabs.me}</h1>
        <a className="gear" href="#settings" aria-label={t.settings}><Icon name="settings" /></a>
      </header>
      {error && <p className="alert">{error}</p>}
      {!data && !error && <p className="empty">{t.loading}</p>}
      {data && (
        <>
          {data.body && <BodyCard body={data.body} goal={data.body_goal} person={data.person} />}
          <LatestPhotos quiet={data.minor || !data.person.body} />
          {data.person.body && !data.minor && asked.length > 0 && (
            <section>
              <h3>{t.about_you.invitation}</h3>
              <p className="note">{t.about_you.why}</p>
              <AboutYou person={data.person} onSaved={reload} />
            </section>
          )}
          {data.person.body && !data.minor && !asked.length && data.missing.includes("weight") && <p className="note">{t.about_you.weight_missing}</p>}
          {data.rank && <RankCard rank={data.rank} />}
          {data.assessment && (
            <section>
              <h3>{t.me.assessment}</h3>
              <Correctable doc={data.assessment} onChange={reload} />
            </section>
          )}
          <a className="latest" href="#known">
            <Icon name="known" />
            <span><b>{t.traits.title}</b><span className="note">{t.coach_knows_note}</span></span>
            <Icon name="next" />
          </a>
        </>
      )}
    </>
  );
}

function BodyCard({ body, goal, person }: { body: Body; goal: Profile["body_goal"]; person: Profile["person"] }) {
  const [ahead, setAhead] = useState(false);
  const { height, sex, shape } = person as { height: number; sex: Shape["sex"]; shape: Profile["person"]["shape"] };
  const now = { weight: body.weight, fat: body.fat, height, lean: body.lean_index / body.lean_median, build: shape ?? {} };
  const belly = bellyOf(body.waist, now);
  const shown = ahead && goal ? { ...now, ...goal, lean: (goal.weight * (100 - goal.fat)) / 100 / (height / 100) ** 2 / body.lean_median } : now;
  const fat = (shown.weight * shown.fat) / 100;
  const share = ahead ? `${amount(shown.fat)} %` : `${t.range(amount(body.low), amount(body.high))} %`;
  return (
    <div className="hero body">
      <div>
        <Silhouette shape={{ ...shown, sex, belly }} label={t.me.silhouette(amount(shown.weight), share)} />
        <p className="note">{amount(height)} cm<br />{t.me.turn}</p>
      </div>
      <div>
        {goal && (
          <div className="segments" role="group">
            <button aria-pressed={!ahead} onClick={() => setAhead(false)}>{t.today}</button>
            <button aria-pressed={ahead} onClick={() => setAhead(true)}>{t.me.goal}</button>
          </div>
        )}
        <dl>
          <div><dt>{t.me.weight}</dt><dd>{amount(shown.weight)} <small>{"kg"}</small></dd></div>
          <div><dt><i className="key fat" />{t.me.fat}</dt><dd>{share}<small>{t.me.about(amount(fat))}</small></dd></div>
          <div><dt><i className="key lean" />{t.me.lean}</dt><dd>{amount(shown.weight - fat)} <small>{"kg"}</small></dd></div>
        </dl>
        <p className="note">{ahead ? t.me.goal_note : t.me.from[body.from]}</p>
        <p className="note">{t.me.healthy(...body.healthy)}</p>
      </div>
    </div>
  );
}

function RankCard({ rank: { grade, score, missing, axes } }: { rank: Rank }) {
  const { letter, name } = t.me.grades[grade]!;
  const next = t.me.grades[grade + 1];
  const least = axes.toSorted((a, b) => a.score - b.score)[0]!;
  return (
    <section className="rank">
      <div className="grade">
        <b className={`letter g${grade}`}>{letter}</b>
        <p><strong>{name}</strong><span className="note">{next && missing !== null ? t.me.next(missing, next.name) : t.me.top}</span></p>
      </div>
      <ul>
        {axes.map((a) => (
          <li key={a.key}>
            <span>{t.me.axes[a.key]}</span>
            <small>{[a.unit.startsWith("/") ? `${amount(a.value)}${a.unit}` : spoken(a), a.rough && t.me.rough].filter(Boolean).join(", ")}</small>
            <progress max={100} value={a.score} aria-label={t.me.axes[a.key]} />
          </li>
        ))}
      </ul>
      {score < 95 && <p className="note">{t.me.margin(t.me.axes[least.key])}</p>}
      <details>
        <summary className="note">{t.me.how}<Icon name="next" /></summary>
        <p className="note">{t.me.explain}</p>
        <p className="note">{t.me.grades.map((g) => `${g.letter} ${g.name}`).join(" · ")}</p>
      </details>
    </section>
  );
}
