import { useState } from "react";
import { LANGUAGES, LANGUAGE_CODES, type Language } from "../languages/index.ts";
import type { PageData } from "../server/page.ts";
import type { Doc } from "../server/store.ts";
import { api, capital, shortDay, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";
import { language, setLanguage, t } from "./language.ts";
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
        <h1>{t.tabs.me}</h1>
      </header>
      {error && <p className="alert">{error}</p>}
      {data?.length === 0 && <p className="empty">{t.coach_knows_nothing}</p>}
      {shown.length > 0 && (
        <>
          <h2 className="group">{t.coach_knows}</h2>
          <section className="documents">{shown.map((d) => <Document key={d.id} doc={d} onChange={reload} />)}</section>
          <p className="note">{t.you_can_correct}</p>
        </>
      )}
      {hidden > 0 && !archives && <button className="wide" onClick={() => setArchives(true)}>{t.see_archives(hidden)}</button>}
      <WatchSettings />
      <Settings />
      <h2 className="group">{t.your_data}</h2>
      <section className="documents">
        {page && (
          <p className="line">{t.last_copy} <span>{page.last_backup ? shortDay(page.last_backup.slice(0, 10)) : t.no_copy}</span></p>
        )}
        <a className="line" href="/api/export" download>{t.download}</a>
        <button className="line" onClick={() => api("logout", { method: "POST" }).finally(onSignOut)}>{t.sign_out}</button>
      </section>
    </>
  );
}

function Settings() {
  const [error, setError] = useState("");
  const choose = (next: Language) =>
    api("save", { method: "POST", body: { person: { language: next } } }).then(() => (setError(""), setLanguage(next)), (e: Error) => setError(e.message));
  return (
    <>
      <h2 className="group">{t.settings}</h2>
      <section className="documents">
        <label className="line">
          {t.language}
          <select value={language} onChange={(e) => choose(e.target.value as Language)}>
            {LANGUAGE_CODES.map((code) => <option key={code} value={code} lang={code}>{LANGUAGES[code].name}</option>)}
          </select>
        </label>
      </section>
      {error ? <p className="alert">{error}</p> : <p className="note">{t.language_note}</p>}
    </>
  );
}

/** The kinds the coach always uses have a name in each language. */
const kindName = (kind: string) => capital((t.kinds as Record<string, string>)[kind.toLowerCase()] ?? kind);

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
      <summary><span><b>{doc.title}</b><span className="note">{kindName(doc.kind)}</span></span><Icon name="next" /></summary>
      <p className="note">
        {[t.updated(shortDay(doc.updated_at.slice(0, 10)), doc.author === "person"), doc.review_on && t.review_on(shortDay(doc.review_on))].filter(Boolean).join(". ")}
      </p>
      {draft === null ? (
        <>
          <Text>{doc.body}</Text>
          <div className="actions">
            <button onClick={() => setDraft(doc.body)}>{t.correct}</button>
            <Confirm label={t.delete} question={t.delete_document(doc.title)} onConfirm={() => api("forget", { method: "POST", body: { documents: [doc.id] } }).then(onChange)} />
          </div>
        </>
      ) : (
        <>
          <textarea aria-label={doc.title} value={draft} rows={Math.min(24, draft.split("\n").length + 4)} onChange={(e) => setDraft(e.target.value)} />
          {error && <p className="alert">{error}</p>}
          <div className="actions">
            <button className="primary" onClick={save}>{t.save}</button>
            <button className="quiet" onClick={() => setDraft(null)}>{t.cancel}</button>
          </div>
        </>
      )}
    </details>
  );
}
