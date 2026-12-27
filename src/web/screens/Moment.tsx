import type { Opened, Told } from "../../server/page/moment.ts";
import { api, capital, fullDay, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Blocks } from "../parts/Activity.tsx";
import { PlannedAndDone } from "../parts/Plan.tsx";
import { Confirm } from "../ui/Confirm.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Waiting } from "../ui/State.tsx";
import { Session } from "./Session.tsx";

/** One moment, or one session of the program, whatever screen it was opened from. `from` names the one to go back to. */
export function Moment({ of, id, from, back }: { of: "moment" | "routine"; id: string; from: string; back: string }) {
  const { data, error, reload } = useApi<Opened>(`${of}s/${id}`);
  return (
    <>
      <a className="back" href={`#${back}`}><Icon name="back" />{from}</a>
      <Waiting data={data} error={error} />
      {data?.told && <What told={data.told} onChange={reload} onGone={() => { location.hash = back; }} />}
      {data?.session && <Session session={data.session} reload={reload} />}
    </>
  );
}

/** What happened. */
function What({ told, onChange, onGone }: { told: Told; onChange: () => void; onGone: () => void }) {
  return (
    <>
      <header>
        <p>{[capital(told.type), capital(fullDay(told.day)), told.time].filter(Boolean).join(" · ")}</p>
        <h1>{told.title}</h1>
      </header>
      {told.auto === "waiting" && <p className="note">{t.sources.waiting_for_coach}</p>}
      {told.estimated && <p className="note">{t.estimate}</p>}
      {told.measures.some((m) => m.guessed) && <p className="note">{t.watch.guessed}</p>}
      {told.compared.some((c) => c.done.length || c.maybe) && <PlannedAndDone compared={told.compared} moment={told.id} onChange={onChange} />}
      <Blocks blocks={told.blocks} text={told.text} />
      {told.others.length > 0 && (
        <details className="others">
          <summary>{t.other_figures}<Icon name="next" /></summary>
          <Blocks blocks={told.others} text="" />
        </details>
      )}
      {told.photos.length > 0 && (
        <section>{told.photos.map((p) => <img key={p.id} src={`/api/photos/${p.id}/file`} alt={p.caption || t.photo} />)}</section>
      )}
      {told.words.length > 0 && (
        <section>
          <h3>{t.your_words}</h3>
          {told.words.map((m) => <blockquote key={m.id}>{m.text}</blockquote>)}
        </section>
      )}
      <Confirm label={t.delete} question={t.delete_entry} onConfirm={() => api("forget", { method: "POST", body: { moments: [told.id] } }).then(onGone)} />
    </>
  );
}
