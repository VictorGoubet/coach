import { useDeferredValue, useState } from "react";
import type { Entry, SearchHit } from "../server/store.ts";
import { amount, api, capital, fullDay, monthName, shortWeekday, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";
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
      <header><h1>Historique</h1></header>
      <div className="search">
        <Icon name="search" />
        <input type="search" placeholder="Séance, douleur, repas…" aria-label="Chercher" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button aria-expanded={period} onClick={() => (setPeriod(!period), setFrom(""), setTo(""))}>{period ? "Tout" : "Période"}</button>
      </div>
      {period && (
        <div className="period">
          <label>Du <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>au <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      )}
      {error && <p className="alert">{error}</p>}
      {data?.length === 0 && <p className="empty">{query || from || to ? "Rien trouvé." : "Ton journal est encore vide."}</p>}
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
      {data?.length === limit && <button className="wide" onClick={() => setLimit(limit + 200)}>Voir plus</button>}
    </>
  );
}

type Shown = Entry & { said: { id: number; text: string }[]; photos: { id: number; caption: string }[] };

function Detail({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error } = useApi<Shown>(`show/entry/${id}`);
  return (
    <>
      <button className="back" onClick={onClose}><Icon name="back" />Historique</button>
      {!data && <p className="empty">{error ?? "Chargement…"}</p>}
      {data && (
        <>
          <header>
            <p>{capital(fullDay(data.day))}{data.time && `, ${data.time}`}</p>
            <h1>{data.title}</h1>
          </header>
          {data.text && <section><Text>{data.text}</Text></section>}
          {data.measures.length > 0 && (
            <section>
              {data.estimated && <h3>Estimation</h3>}
              <dl>
                {data.measures.map((m, i) => (
                  <div key={i}>
                    <dt>{capital(m.subject ? `${m.subject}, ${m.name}` : m.name)}{m.group !== null && ` (${m.group})`}</dt>
                    <dd>{amount(m.value)} {m.unit}{m.low !== null && m.high !== null && <small> {amount(m.low)} à {amount(m.high)}</small>}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {data.photos.length > 0 && (
            <section>{data.photos.map((p) => <img key={p.id} src={`/api/photos/${p.id}/file`} alt={p.caption || "Photo"} />)}</section>
          )}
          {data.said.length > 0 && (
            <section>
              <h3>Tes mots</h3>
              {data.said.map((m) => <blockquote key={m.id}>{m.text}</blockquote>)}
            </section>
          )}
          <Confirm
            label="Supprimer" question="Supprimer définitivement cette entrée, tes mots et ses photos ?"
            onConfirm={() => api("forget", { method: "POST", body: { entries: [id] } }).then(onClose)}
          />
        </>
      )}
    </>
  );
}
