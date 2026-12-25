import { useState } from "react";
import type { WatchKey } from "../languages/index.ts";
import type { GarminStatus } from "../server/garmin.ts";
import type { WatchToday } from "../server/store.ts";
import { amount, api, capital, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";

const KEY_PAGE = "https://connect.garmin.com/app/settings/personalApiToken";
/** What tells most about today comes first; the rest is a question to the coach away. */
const FIRST: (WatchKey | null)[] = ["sleep", "hrv", "resting_heart_rate", "body_battery"];
/** Named in the language of the page, even when the measure was created in another. */
const label = ({ key, name, subject }: WatchToday["values"][number]) =>
  (key && t.watch.short[key]) ?? capital([key ? t.watch.measures[key] : name, subject].filter(Boolean).join(", "));

const show = (value: number, unit: string) => {
  if (unit !== "h") return amount(value);
  const minutes = Math.round(value * 60);
  return t.watch.hours(Math.floor(minutes / 60), String(minutes % 60).padStart(2, "0"));
};

export function WatchCard({ watch, today }: { watch: WatchToday; today: string }) {
  const rank = (key: WatchKey | null) => (FIRST.includes(key) ? FIRST.indexOf(key) : FIRST.length);
  const values = watch.values.toSorted((a, b) => rank(a.key) - rank(b.key)).slice(0, 4);
  return (
    <section>
      <h3>{watch.day === today ? t.watch.this_morning : t.watch.yesterday}</h3>
      <div className="watch">
        {values.map((v) => (
          <p key={`${v.name}${v.subject}`}>
            <span>{label(v)}</span>
            <b>{show(v.value, v.unit)} {v.unit !== "h" && !v.unit.startsWith("/") && <small>{v.unit}</small>}</b>
            {v.unreliable && <span>{t.watch.unreliable}</span>}
            {!v.unreliable && v.usual !== null && <span>{t.watch.usually(show(Number.isInteger(v.value) && v.unit !== "h" ? Math.round(v.usual) : v.usual, v.unit))}</span>}
          </p>
        ))}
      </div>
    </section>
  );
}

function ago(instant: string): string {
  const minutes = Math.round((Date.now() - Date.parse(instant)) / 60_000);
  if (minutes < 2) return t.watch.just_now;
  if (minutes < 60) return t.watch.minutes_ago(minutes);
  const hours = Math.round(minutes / 60);
  return hours < 48 ? t.watch.hours_ago(hours) : t.watch.days_ago(Math.round(hours / 24));
}

export function WatchSettings() {
  const { data, reload } = useApi<GarminStatus>("garmin");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!data) return null;
  const connect = async () => {
    setBusy(true);
    setError("");
    try {
      await api("garmin", { method: "POST", body: { key } });
      setKey("");
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const refused = data.error === "refused";
  return (
    <>
      <h2 className="group">{t.watch.title}</h2>
      {refused && <p className="alert">{t.watch.key_expired}</p>}
      <section className="documents">
        {data.connected && <p className="line">Garmin Connect <span>{data.last_ok ? ago(data.last_ok) : t.watch.waiting}</span></p>}
        <details key={`${data.connected} ${data.last_ok}`} open={refused}>
          <summary>{data.connected ? t.watch.change_key : t.watch.connect_garmin}<Icon name="next" /></summary>
          <ol className="steps">
            <li><a href={KEY_PAGE} target="_blank" rel="noreferrer">{t.watch.step_open}</a>{t.watch.step_create}</li>
            <li>{t.watch.step_copy}</li>
            <li>{t.watch.step_paste}</li>
          </ol>
          <input type="password" autoComplete="off" aria-label={t.watch.key} placeholder={t.watch.key} value={key} onChange={(e) => setKey(e.target.value)} />
          {error && <p className="alert" role="alert">{error}</p>}
          <div className="actions"><button className="primary" disabled={!key.trim() || busy} onClick={connect}>{busy ? t.watch.connecting : t.watch.connect}</button></div>
          <p className="note">{t.watch.key_note}</p>
        </details>
        {data.connected && (
          <div className="line">
            <Confirm label={t.watch.disconnect} question={t.watch.disconnect_question} onConfirm={() => api("garmin", { method: "DELETE" }).then(reload)} />
          </div>
        )}
      </section>
      {!data.connected && <p className="note">{t.watch.invitation}</p>}
    </>
  );
}
