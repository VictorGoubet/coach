import { useState } from "react";
import type { GarminStatus } from "../server/garmin.ts";
import type { WatchToday } from "../server/store.ts";
import { amount, api, capital, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";

const KEY_PAGE = "https://connect.garmin.com/app/settings/personalApiToken";
/** What tells most about today comes first; the rest is a question to the coach away. */
const FIRST = ["sommeil", "VFC", "fréquence cardiaque au repos", "Body Battery"];
const SHORT: Record<string, string> = { "fréquence cardiaque au repos": "Cœur au repos", VFC: "Variabilité" };

const show = (value: number, unit: string) => {
  if (unit !== "h") return amount(value);
  const minutes = Math.round(value * 60);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
};

export function WatchCard({ watch, today }: { watch: WatchToday; today: string }) {
  const rank = (name: string) => (FIRST.includes(name) ? FIRST.indexOf(name) : FIRST.length);
  const values = watch.values.toSorted((a, b) => rank(a.name) - rank(b.name)).slice(0, 4);
  return (
    <section>
      <h3>{watch.day === today ? "Ta montre ce matin" : "Ta montre hier"}</h3>
      <div className="watch">
        {values.map((v) => (
          <p key={`${v.name}${v.subject}`}>
            <span>{SHORT[v.name] ?? capital(v.subject ? `${v.name}, ${v.subject}` : v.name)}</span>
            <b>{show(v.value, v.unit)} {v.unit !== "h" && !v.unit.startsWith("sur ") && <small>{v.unit}</small>}</b>
            {v.usual !== null && <span>D'habitude {show(Number.isInteger(v.value) && v.unit !== "h" ? Math.round(v.usual) : v.usual, v.unit)}</span>}
          </p>
        ))}
      </div>
    </section>
  );
}

function ago(instant: string): string {
  const minutes = Math.round((Date.now() - Date.parse(instant)) / 60_000);
  if (minutes < 2) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `il y a ${hours} h` : `il y a ${Math.round(hours / 24)} jours`;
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
      <h2 className="group">Ta montre</h2>
      {refused && <p className="alert">Garmin refuse ta clé : elle a sans doute expiré. Crée-en une nouvelle, tes données restent là.</p>}
      <section className="documents">
        {data.connected && <p className="line">Garmin Connect <span>{data.last_ok ? ago(data.last_ok) : "en attente"}</span></p>}
        <details key={`${data.connected} ${data.last_ok}`} open={refused}>
          <summary>{data.connected ? "Changer la clé" : "Connecter une montre Garmin"}<Icon name="next" /></summary>
          <ol className="steps">
            <li><a href={KEY_PAGE} target="_blank" rel="noreferrer">Ouvre ton compte Garmin</a>, puis touche « Create Key » (Créer une clé).</li>
            <li>Choisis la durée la plus longue et copie la clé. Garmin ne la montre qu'une fois.</li>
            <li>Colle-la ici, jamais dans une discussion.</li>
          </ol>
          <input type="password" autoComplete="off" aria-label="Clé Garmin" placeholder="Clé Garmin" value={key} onChange={(e) => setKey(e.target.value)} />
          {error && <p className="alert" role="alert">{error}</p>}
          <div className="actions"><button className="primary" disabled={!key.trim() || busy} onClick={connect}>{busy ? "Connexion…" : "Connecter"}</button></div>
          <p className="note">La clé ne permet que de lire tes propres données. Elle est gardée chiffrée.</p>
        </details>
        {data.connected && (
          <div className="line">
            <Confirm label="Déconnecter" question="Arrêter de lire ta montre ? Ce qui est déjà enregistré reste." onConfirm={() => api("garmin", { method: "DELETE" }).then(reload)} />
          </div>
        )}
      </section>
      {!data.connected && <p className="note">Tes activités, ton sommeil et ta récupération arriveront tout seuls, quel que soit ton sport.</p>}
    </>
  );
}
