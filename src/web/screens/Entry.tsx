import type { Entry as Told } from "../../server/data/model.ts";
import type { Drawn } from "../../server/page/layout.ts";
import type { Compared } from "../../server/training/exercises.ts";
import { api, capital, fullDay, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Blocks } from "../parts/Activity.tsx";
import { PlannedAndDone } from "../parts/Plan.tsx";
import { Confirm } from "../ui/Confirm.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Waiting } from "../ui/State.tsx";

type Shown = Told & Drawn & { name: string } & { compared?: Compared[]; said: { id: number; source: string; text: string }[]; photos: { id: number; caption: string }[] };

/** What happened, whatever screen it was opened from. */
export function Entry({ id, from, onClose }: { id: number; from: string; onClose: () => void }) {
  const { data, error, reload } = useApi<Shown>(`show/entry/${id}`);
  const words = data?.said.filter((m) => m.source !== "watch") ?? [];
  return (
    <>
      <button className="back" onClick={onClose}><Icon name="back" />{from}</button>
      <Waiting data={data} error={error} />
      {data && (
        <>
          <header>
            <p>{[capital(data.type), capital(fullDay(data.day)), data.time].filter(Boolean).join(" · ")}</p>
            <h1>{data.name}</h1>
          </header>
          {data.name !== data.title && !data.auto && <p className="lead">{data.title}</p>}
          {data.auto === "waiting" && <p className="note">{t.sources.waiting_for_coach}</p>}
          {data.estimated && <p className="note">{t.estimate}</p>}
          {data.measures.some((m) => m.guessed) && <p className="note">{t.watch.guessed}</p>}
          {data.compared?.some((c) => c.done || c.maybe) && <PlannedAndDone compared={data.compared} entry={id} onChange={reload} />}
          <Blocks blocks={data.blocks} text={data.text} />
          {data.others.length > 0 && (
            <details className="others">
              <summary>{t.other_figures}<Icon name="next" /></summary>
              <Blocks blocks={data.others} text="" />
            </details>
          )}
          {data.photos.length > 0 && (
            <section>{data.photos.map((p) => <img key={p.id} src={`/api/photos/${p.id}/file`} alt={p.caption || t.photo} />)}</section>
          )}
          {words.length > 0 && (
            <section>
              <h3>{t.your_words}</h3>
              {words.map((m) => <blockquote key={m.id}>{m.text}</blockquote>)}
            </section>
          )}
          <Confirm
            label={t.delete} question={t.delete_entry}
            onConfirm={() => api("forget", { method: "POST", body: { entries: [id] } }).then(onClose)}
          />
        </>
      )}
    </>
  );
}
