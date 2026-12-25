import { useState } from "react";
import type { PageData } from "../server/page.ts";
import type { Doc } from "../server/store.ts";
import { api, capital, shortDay, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";
import { Text } from "./Text.tsx";
import { WatchSettings } from "./Watch.tsx";

export function Me({ onSignOut }: { onSignOut: () => void }) {
  const { data, error, reload } = useApi<Doc[]>("documents");
  const page = useApi<PageData>("page").data;
  const [archives, setArchives] = useState(false);
  const isArchive = (d: Doc) => !d.active || d.load === "search";
  const order = { always: 0, session: 1, search: 2 };
  const shown = (data ?? []).filter((d) => archives || !isArchive(d)).sort((a, b) => order[a.load] - order[b.load] || a.id - b.id);
  const hidden = (data ?? []).filter(isArchive).length;
  return (
    <>
      <header>
        <h1>Moi</h1>
      </header>
      {error && <p className="alert">{error}</p>}
      {data?.length === 0 && <p className="empty">Rien pour l'instant. Il apprendra à te connaître en discutant.</p>}
      {shown.length > 0 && (
        <>
          <h2 className="group">Ce que ton coach sait</h2>
          <section className="documents">{shown.map((d) => <Document key={d.id} doc={d} onChange={reload} />)}</section>
          <p className="note">Tu peux tout corriger. Ta version l'emporte sur la sienne.</p>
        </>
      )}
      {hidden > 0 && !archives && <button className="wide" onClick={() => setArchives(true)}>Voir les archives ({hidden})</button>}
      <WatchSettings />
      <h2 className="group">Tes données</h2>
      <section className="documents">
        {page && (
          <p className="line">Dernière copie de secours <span>{page.last_backup ? shortDay(page.last_backup.slice(0, 10)) : "aucune"}</span></p>
        )}
        <a className="line" href="/api/export" download>Tout télécharger</a>
        <button className="line" onClick={() => api("logout", { method: "POST" }).finally(onSignOut)}>Se déconnecter</button>
      </section>
    </>
  );
}

function Document({ doc, onChange }: { doc: Doc; onChange: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const save = () =>
    api("save", { method: "POST", body: { documents: [{ id: doc.id, body: draft }] } }).then(
      () => (setDraft(null), setError(""), onChange()),
      (e: Error) => setError(e.message),
    );
  return (
    <details>
      <summary><span><b>{doc.title}</b><span className="note">{capital(doc.kind)}</span></span><Icon name="next" /></summary>
      <p className="note">
        Mis à jour le {shortDay(doc.updated_at.slice(0, 10))} par {doc.author === "person" ? "toi" : "ton coach"}
        {doc.review_on && `. Bilan prévu le ${shortDay(doc.review_on)}`}
      </p>
      {draft === null ? (
        <>
          <Text>{doc.body}</Text>
          <div className="actions">
            <button onClick={() => setDraft(doc.body)}>Corriger</button>
            <Confirm label="Supprimer" question={`Supprimer définitivement « ${doc.title} » et ses anciennes versions ?`} onConfirm={() => api("forget", { method: "POST", body: { documents: [doc.id] } }).then(onChange)} />
          </div>
        </>
      ) : (
        <>
          <textarea aria-label={doc.title} value={draft} rows={Math.min(24, draft.split("\n").length + 4)} onChange={(e) => setDraft(e.target.value)} />
          {error && <p className="alert">{error}</p>}
          <div className="actions">
            <button className="primary" onClick={save}>Enregistrer</button>
            <button className="quiet" onClick={() => setDraft(null)}>Annuler</button>
          </div>
        </>
      )}
    </details>
  );
}
