import { useState } from "react";
import type { SourceStatus } from "../../server/sources/index.ts";
import { api, monthName, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Confirm } from "../ui/Confirm.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert } from "../ui/State.tsx";

function ago(instant: string): string {
  const minutes = Math.round((Date.now() - Date.parse(instant)) / 60_000);
  if (minutes < 2) return t.watch.just_now;
  if (minutes < 60) return t.watch.minutes_ago(minutes);
  const hours = Math.round(minutes / 60);
  return hours < 48 ? t.watch.hours_ago(hours) : t.watch.days_ago(Math.round(hours / 24));
}

/** Where the data comes from. Each source brings its own steps; the rest is the same for all. */
export function Sources() {
  const { data, reload } = useApi<SourceStatus[]>("sources");
  if (!data) return null;
  return (
    <>
      <h2 className="group">{t.sources.title}</h2>
      {data.map((source) => <Source key={source.name} source={source} onChange={reload} />)}
      {!data.some((s) => s.connected) && <p className="note">{t.sources.invitation}</p>}
    </>
  );
}

function Source({ source, onChange }: { source: SourceStatus; onChange: () => void }) {
  const { name, label, connected } = source;
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const steps = t.sources.steps[name];
  const connect = () => {
    setBusy(true);
    api(`sources/${name}`, { method: "POST", body: { key } })
      .then(() => (setKey(""), setError(""), onChange()), (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <>
      {source.error === "refused" && <Alert>{t.sources.key_expired(label)}</Alert>}
      <section className="documents">
        {connected && <p className="line">{label} <span>{source.last_ok ? ago(source.last_ok) : t.watch.waiting}</span></p>}
        <details open={source.error === "refused" || undefined}>
          <summary>{connected ? t.sources.change_key : t.sources.connect_to(label)}<Icon name="next" /></summary>
          {steps && (
            <ol className="steps">
              <li><a href={source.key_page} target="_blank" rel="noreferrer">{steps.open}</a>{steps.then}</li>
              <li>{steps.copy}</li>
            </ol>
          )}
          <input type="password" autoComplete="off" aria-label={t.sources.key} placeholder={t.sources.key} value={key} onChange={(e) => setKey(e.target.value)} />
          <Alert>{error}</Alert>
          <div className="actions"><button className="primary" disabled={!key.trim() || busy} onClick={connect}>{busy ? t.sources.connecting : t.sources.connect}</button></div>
          <p className="note">{t.sources.key_note}</p>
        </details>
        {connected && (
          <div className="line">
            <Confirm label={t.sources.disconnect} question={t.sources.disconnect_question} onConfirm={() => api(`sources/${name}`, { method: "DELETE" }).then(onChange)} />
          </div>
        )}
      </section>
      {source.history_from && <p className="note">{t.sources.history(monthName(source.history_from))}</p>}
    </>
  );
}
