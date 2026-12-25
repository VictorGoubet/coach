import { useDeferredValue, useState } from "react";
import type { Entry, Journal } from "../server/store.ts";
import { amount, api, capital, figures, fullDay, monthName, shortWeekday, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";
import { Text } from "./Text.tsx";

export function History() {
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [type, setType] = useState("");
  const [period, setPeriod] = useState(false);
  const [limit, setLimit] = useState(100);
  const search = useDeferredValue(query);
  const params = new URLSearchParams({ limit: String(limit), ...(type ? { type } : {}), ...(search ? { query: search } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const { data, error, reload } = useApi<Journal>(`journal?${params}`);
  const months = [...Map.groupBy(data?.entries ?? [], (e) => e.day.slice(0, 7))];

  if (open !== null) return <Detail id={open} onClose={() => (setOpen(null), reload())} />;
  return (
    <>
      <header><h1>{t.tabs.history}</h1></header>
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
      {(data?.types.length ?? 0) > 1 && (
        <div className="chips">
          <button aria-pressed={type === ""} onClick={() => setType("")}>{t.all}</button>
          {data!.types.map((x) => <button key={x.type} aria-pressed={type === x.type} onClick={() => (setType(x.type), setLimit(100))}>{capital(x.type)} <small>{x.count}</small></button>)}
        </div>
      )}
      {error && <p className="alert">{error}</p>}
      {!data && !error && <p className="empty">{t.loading}</p>}
      {data?.entries.length === 0 && <p className="empty">{query || from || to || type ? t.nothing_found : t.journal_empty}</p>}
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
                      {(e.measures.length > 0 || e.text) && <span className="note">{[figures(e.measures), e.text.replaceAll("\n", " ")].filter(Boolean).join(" · ")}</span>}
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

type Shown = Entry & { said: { id: number; source: string; text: string }[]; photos: { id: number; caption: string }[] };

function Detail({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error } = useApi<Shown>(`show/entry/${id}`);
  const words = data?.said.filter((m) => m.source !== "watch") ?? [];
  return (
    <>
      <button className="back" onClick={onClose}><Icon name="back" />{t.tabs.history}</button>
      {!data && <p className="empty">{error ?? t.loading}</p>}
      {data && (
        <>
          <header>
            <p>{capital(fullDay(data.day))}{data.time && `, ${data.time}`}</p>
            <h1>{data.title}</h1>
          </header>
          {data.auto === "waiting" && <p className="note">{t.sources.waiting_for_coach}</p>}
          {data.text && <section><Text>{data.text}</Text></section>}
          {data.measures.length > 0 && (
            <section>
              {data.estimated && <h3>{t.estimate}</h3>}
              <dl>
                {data.measures.map((m, i) => (
                  <div key={i}>
                    <dt>{capital(m.name)}{m.group !== null && ` (${m.group})`}</dt>
                    <dd>{figures([m])}{m.low !== null && m.high !== null && <small> {t.range(amount(m.low), amount(m.high))}</small>}</dd>
                  </div>
                ))}
              </dl>
            </section>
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
