import { useState } from "react";
import type { Body, Goal, Profile, Rank } from "../server/profile.ts";
import type { Doc } from "../server/store.ts";
import type { Trend } from "../server/trends.ts";
import { amount, api, capital, measureName, monthName, shortDay, spoken, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";
import { LatestPhotos } from "./Photos.tsx";
import { AboutYou } from "./Settings.tsx";
import { type Shape, Silhouette, bellyOf } from "./Silhouette.tsx";
import { Text } from "./Text.tsx";
import { Traits } from "./Traits.tsx";
import { Cards, Detail } from "./Trends.tsx";

export function Me() {
  const { data, error, reload } = useApi<Profile>("profile");
  const [open, setOpen] = useState<Trend | null>(null);
  if (open) return <Detail trend={open} days={28} back={t.tabs.me} onClose={() => setOpen(null)} />;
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
              <Text>{data.assessment.body}</Text>
              <p className="note below">{t.updated(shortDay(data.assessment.updated_at.slice(0, 10)), data.assessment.author === "person")}</p>
            </section>
          )}
          {(data.aim || data.goals.length > 0) && (
            <>
              <h2 className="group">{t.me.goals}</h2>
              {data.aim && <section><h3>{data.aim.title}</h3><Text>{data.aim.body}</Text></section>}
              <section className="rows goals">{data.goals.map((g) => <GoalRow key={`${g.name}${g.subject}`} goal={g} />)}</section>
            </>
          )}
          <Traits />
          {data.health.length > 0 && (
            <>
              <h2 className="group">{t.me.health} <small>{t.me.four_weeks}</small></h2>
              <Cards trends={data.health} onOpen={(trend) => (setOpen(trend), scrollTo(0, 0))} />
            </>
          )}
          {data.history && (
            <>
              <h2 className="group">{t.me.path}</h2>
              <section>
                <div className="chosen">
                  <p><b>{amount(data.history.sessions)}</b><span>{t.me.sessions}</span></p>
                  {data.history.hours > 0 && <p><b>{amount(data.history.hours)} <small>{"h"}</small></b><span>{t.me.hours}</span></p>}
                </div>
                <p className="note below">{t.me.since(monthName(data.history.since), data.history.types.map((x) => `${x.type} (${amount(x.count)})`).join(", "))}</p>
              </section>
            </>
          )}
        </>
      )}
      <Known />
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

function GoalRow({ goal: g }: { goal: Goal }) {
  const shown = (value: number) => spoken({ name: g.name, value, unit: g.unit });
  return (
    <div>
      <div>
        <b>{measureName(g, true)}</b>
        <span>{g.now === null || g.per ? "" : `${shown(g.now)} → `}<strong>{g.max === null ? shown(g.value) : t.range(shown(g.value), shown(g.max))}</strong>{g.per && ` ${t.me.per[g.per]}`}</span>
      </div>
      {g.progress !== null && <progress max={1} value={g.progress} aria-label={measureName(g)} />}
      <p className="note">{[g.per && g.so_far !== null && t.me.so_far[g.per](shown(g.so_far)), g.per && g.now !== null && t.me.lately(shown(g.now)), !g.per && g.max === null && g.start !== null && g.start !== g.value && t.me.started(shown(g.start)), g.by && t.me.by(shortDay(g.by))].filter(Boolean).join(" · ")}</p>
    </div>
  );
}

function Known() {
  const { data, error, reload } = useApi<Doc[]>("documents");
  const [archives, setArchives] = useState(false);
  const isArchive = (d: Doc) => !d.active || d.load === "search";
  const order = { always: 0, session: 1, search: 2 };
  const shown = (data ?? []).filter((d) => archives || !isArchive(d)).sort((a, b) => order[a.load] - order[b.load] || a.id - b.id);
  const hidden = (data ?? []).filter(isArchive).length;
  return (
    <>
      {error && <p className="alert">{error}</p>}
      {shown.length > 0 && (
        <>
          <h2 className="group">{t.coach_knows}</h2>
          <section className="documents">{shown.map((d) => <Document key={d.id} doc={d} onChange={reload} />)}</section>
          <p className="note">{t.you_can_correct}</p>
        </>
      )}
      {hidden > 0 && !archives && <button className="wide" onClick={() => setArchives(true)}>{t.see_archives(hidden)}</button>}
    </>
  );
}

/** The kinds the coach always uses have a name in each language. */
const kindName = (kind: string) => capital((t.kinds as Record<string, string>)[kind.toLowerCase()] ?? kind);

function Document({ doc, onChange }: { doc: Doc; onChange: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const save = () =>
    api("save", { method: "POST", body: { documents: [{ id: doc.id, body: draft }] } }).then(
      () => (setDraft(null), setError(""), onChange()),
      (e: Error) => setError(e.message),
    );
  return (
    <details>
      <summary><span><b>{doc.title}</b><span className="note">{kindName(doc.kind)}</span></span><Icon name="next" /></summary>
      <p className="note">
        {[t.updated(shortDay(doc.updated_at.slice(0, 10)), doc.author === "person"), doc.review_on && t.review_on(shortDay(doc.review_on))].filter(Boolean).join(". ")}
      </p>
      {draft === null ? (
        <>
          <Text>{doc.body}</Text>
          <div className="actions">
            <button onClick={() => setDraft(doc.body)}>{t.correct}</button>
            <Confirm label={t.delete} question={t.delete_document(doc.title)} onConfirm={() => api("forget", { method: "POST", body: { documents: [doc.id] } }).then(onChange)} />
          </div>
        </>
      ) : (
        <>
          <textarea aria-label={doc.title} value={draft} rows={Math.min(24, draft.split("\n").length + 4)} onChange={(e) => setDraft(e.target.value)} />
          {error && <p className="alert">{error}</p>}
          <div className="actions">
            <button className="primary" onClick={save}>{t.save}</button>
            <button className="quiet" onClick={() => setDraft(null)}>{t.cancel}</button>
          </div>
        </>
      )}
    </details>
  );
}
