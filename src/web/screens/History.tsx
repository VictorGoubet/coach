import { type ReactNode, useDeferredValue } from "react";
import type { Journal } from "../../server/data/model.ts";
import { capital, monthName, useApi, useKept } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { EntryRow } from "../parts/EntryRow.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Waiting } from "../ui/State.tsx";

/** Everything noted, one by one. */
export function History({ top, type: wanted, setType }: { top: ReactNode; type: string; setType: (type: string) => void }) {
  const [query, setQuery] = useKept("journal query", "");
  const [from, setFrom] = useKept("journal from", "");
  const [to, setTo] = useKept("journal to", "");
  const [period, setPeriod] = useKept("journal period", false);
  const [limit, setLimit] = useKept("journal limit", 100);
  const search = useDeferredValue(query);
  const params = new URLSearchParams({ limit: String(limit), ...(wanted ? { type: wanted } : {}), ...(search ? { query: search } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const { data, error } = useApi<Journal>(`journal?${params}`);
  const months = [...Map.groupBy(data?.entries ?? [], (e) => e.day.slice(0, 7))];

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
          <section className="entries">
            {entries.map((e) => <EntryRow key={e.id} entry={e} dated />)}
          </section>
        </div>
      ))}
      {data?.entries.length === limit && <button className="wide" onClick={() => setLimit(limit + 200)}>{t.see_more}</button>}
    </>
  );
}
