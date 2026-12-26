import { type ReactNode, useDeferredValue, useState } from "react";
import type { Entry, Journal } from "../../server/data/model.ts";
import type { Drawn } from "../../server/page/layout.ts";
import type { Compared } from "../../server/training/exercises.ts";
import { api, capital, fullDay, monthName, shortWeekday, spoken, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Blocks } from "../parts/Activity.tsx";
import { PlannedAndDone } from "../parts/Plan.tsx";
import { Confirm } from "../ui/Confirm.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Waiting } from "../ui/State.tsx";

/** Everything noted, one by one. */
export function History({ top, type: wanted, setType }: { top: ReactNode; type: string; setType: (type: string) => void }) {
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [period, setPeriod] = useState(false);
  const [limit, setLimit] = useState(100);
  const search = useDeferredValue(query);
  const params = new URLSearchParams({ limit: String(limit), ...(wanted ? { type: wanted } : {}), ...(search ? { query: search } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const { data, error, reload } = useApi<Journal>(`journal?${params}`);
  const months = [...Map.groupBy(data?.entries ?? [], (e) => e.day.slice(0, 7))];

  if (open !== null) return <Detail id={open} onClose={() => (setOpen(null), reload())} />;
  return (
    <>
      {top}
      {(data?.types.length ?? 0) > 1 && (
        <div className="chips">
          <button aria-pressed={wanted === ""} onClick={() => setType("")}>{t.all}</button>
          {data!.types.map((x) => <button key={x.type} aria-pressed={wanted === x.type} onClick={() => (setType(x.type), setLimit(100))}>{capital(x.type)} <small>{x.count}</small></button>)}
        </div>
      )}
      <div className="search">
        <Icon name="search" />
        <input type="search" placeholder={t.search_example} aria-label={t.search} value={query} onChange={(e) => setQuery(e.target.value)} />
        <button aria-expanded={period} onClick={() => (setPeriod(!period), setFrom(""), setTo(""))}>{period ? t.all : t.period}</button>
      </div>
      {period && (
        <div className="period">
          <label>{t.from} <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>{t.to} <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      )}
      <Waiting data={data} error={error} />
      {data?.entries.length === 0 && <p className="empty">{query || from || to || wanted ? t.nothing_found : t.journal_empty}</p>}
      {months.map(([month, entries], i) => (
        <div key={month}>
          <h2 className="group">{capital(monthName(`${month}-01`))}
            {(data!.entries.length < limit || i < months.length - 1) && <small>{entries.length}</small>}</h2>
          <section>
            <ul className="journal">
              {entries.map((e) => (
                <li key={e.id}>
                  <button onClick={() => (setOpen(e.id), scrollTo(0, 0))}>
                    <time dateTime={e.day}><b>{Number(e.day.slice(8))}</b>{shortWeekday(e.day)}</time>
                    <span>
                      <b className="title">{e.title}</b>
                      {(e.card.length > 0 || e.text) && <span className="note">{[...e.card.map(spoken), e.text.replaceAll("\n", " ")].filter(Boolean).join(" · ")}</span>}
                      {e.auto === "waiting" && <span className="note">{t.sources.waiting_for_coach}</span>}
                    </span>
                    <Icon name="next" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ))}
      {data?.entries.length === limit && <button className="wide" onClick={() => setLimit(limit + 200)}>{t.see_more}</button>}
    </>
  );
}

type Shown = Entry & Drawn & { compared?: Compared[]; said: { id: number; source: string; text: string }[]; photos: { id: number; caption: string }[] };

export function Detail({ id, from = t.trends.journal, onClose }: { id: number; from?: string; onClose: () => void }) {
  const { data, error, reload } = useApi<Shown>(`show/entry/${id}`);
  const words = data?.said.filter((m) => m.source !== "watch") ?? [];
  return (
    <>
      <button className="back" onClick={onClose}><Icon name="back" />{from}</button>
      <Waiting data={data} error={error} />
      {data && (
        <>
          <header>
            <p>{capital(fullDay(data.day))}{data.time && `, ${data.time}`}</p>
            <h1>{data.title}</h1>
          </header>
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
