import { useState } from "react";
import type { Body, Profile } from "../../server/progress/profile.ts";
import { amount, capital, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Goals } from "../parts/Goals.tsx";
import { Silhouette, shapeOf } from "../parts/Silhouette.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Waiting } from "../ui/State.tsx";
import { Correctable } from "./Known.tsx";
import { LatestPhotos } from "./Photos.tsx";
import { RankCard } from "./Rank.tsx";
import { AboutYou } from "./Settings.tsx";
import { TapeCard } from "./Tape.tsx";

export function Me() {
  const { data, error, reload } = useApi<Profile>("profile");
  const asked = data?.missing.filter((m) => m !== "weight") ?? [];
  return (
    <>
      <header className="with-action">
        <h1>{t.tabs.me}</h1>
        <a className="gear" href="#settings" aria-label={t.settings}><Icon name="settings" /></a>
      </header>
      <Waiting data={data} error={error} />
      {data && (
        <>
          <div className="you">
            {data.body && <BodyCard body={data.body} goal={data.body_goal} person={data.person} />}
            {data.assessment && (
              <section className="word">
                <h3>{t.me.word}</h3>
                <Correctable doc={data.assessment} onChange={reload} brief />
              </section>
            )}
          </div>
          <Goals />
          <LatestPhotos quiet={data.minor || !data.person.body} />
          {data.person.body && !data.minor && asked.length > 0 && (
            <section>
              <h3>{t.about_you.invitation}</h3>
              <p className="note">{t.about_you.why}</p>
              <AboutYou person={data.person} onSaved={reload} />
            </section>
          )}
          {data.person.body && !data.minor && !asked.length && data.missing.includes("weight") && <p className="note">{t.about_you.weight_missing}</p>}
          {data.tape && <TapeCard tape={data.tape} />}
          {data.rank && <RankCard rank={data.rank} onChange={reload} />}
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
  const now = shapeOf(body, person);
  const { height } = now;
  const shown = ahead && goal ? { ...now, ...goal, lean: (goal.weight * (100 - goal.fat)) / 100 / (height / 100) ** 2 / body.lean_median } : now;
  const fat = (shown.weight * shown.fat) / 100;
  const share = ahead ? `${amount(shown.fat)} %` : `${t.range(amount(body.low), amount(body.high))} %`;
  return (
    <div className="hero body">
      <div>
        <Silhouette shape={shown} label={t.me.silhouette(amount(shown.weight), share)} />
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
          <div><dt>{t.me.weight}</dt><dd>{amount(shown.weight)} <small>kg</small></dd></div>
          <div><dt><i className="key fat" />{t.me.fat}</dt><dd>{share}<small>{t.me.about(amount(fat))}</small></dd></div>
          <div><dt><i className="key lean" />{t.me.lean}</dt><dd>{amount(shown.weight - fat)} <small>kg</small></dd></div>
        </dl>
        {!ahead && <p className="note">{t.me.from[body.from]}</p>}
        <p className="note">{t.me.healthy(...body.healthy)}</p>
      </div>
      {!ahead && body.scale.length > 0 && (
        <details>
          <summary>{t.me.scale}<Icon name="next" /></summary>
          <dl>{body.scale.map((x) => <div key={x.key}><dt>{capital(t.watch.measures[x.key])}</dt><dd>{amount(x.value)} {x.unit && <small>{x.unit}</small>}</dd></div>)}</dl>
          <p className="note">{t.me.scale_note}</p>
        </details>
      )}
    </div>
  );
}
