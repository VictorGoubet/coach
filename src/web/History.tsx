import { useDeferredValue, useState } from "react";
import type { Entry, SearchHit } from "../server/store.ts";
import { amount, api, capital, fullDay, monthName, shortWeekday, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";
import { Text } from "./Text.tsx";

export function History() {
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [period, setPeriod] = useState(false);
  const [limit, setLimit] = useState(100);
  const search = useDeferredValue(query);
  const params = new URLSearchParams({ kind: "entry", limit: String(limit), ...(search ? { query: search } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const { data, error, reload } = useApi<SearchHit[]>(`search?${params}`);
  const months = Map.groupBy(data ?? [], (h) => h.day.slice(0, 7));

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
      {error && <p className="alert">{error}</p>}
      {data?.length === 0 && <p className="empty">{query || from || to ? t.nothing_found : t.journal_empty}</p>}
      {[...months].map(([month, hits]) => (
        <div key={month}>
          <h2 className="group">{capital(monthName(`${month}-01`))}</h2>
          <section>
            <ul className="journal">
              {hits.map((h) => {
                const [title, ...rest] = h.text.split("\n");
                return (
                  <li key={h.id}>
                    <button onClick={() => (setOpen(h.id), scrollTo(0, 0))}>
                      <time dateTime={h.day}><b>{Number(h.day.slice(8))}</b>{shortWeekday(h.day)}</time>
                      <span><b className="title">{title}</b>{rest.length > 0 && <span className="note">{rest.join(" ")}</span>}</span>
                      <Icon name="next" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      ))}
      {data?.length === limit && <button className="wide" onClick={() => setLimit(limit + 200)}>{t.see_more}</button>}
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
          {data.text && <section><Text>{data.text}</Text></section>}
          {data.measures.length > 0 && (
            <section>
              {data.estimated && <h3>{t.estimate}</h3>}
              <dl>
                {data.measures.map((m, i) => (
                  <div key={i}>
                    <dt>{capital(m.subject ? `${m.subject}, ${m.name}` : m.name)}{m.group !== null && ` (${m.group})`}</dt>
                    <dd>{amount(m.value)} {m.unit}{m.low !== null && m.high !== null && <small> {t.range(amount(m.low), amount(m.high))}</small>}</dd>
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
