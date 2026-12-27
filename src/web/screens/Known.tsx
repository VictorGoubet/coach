import { type ReactNode, useState } from "react";
import type { Doc } from "../../server/data/model.ts";
import { api, capital, shortDay, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Traits } from "../parts/Traits.tsx";
import { Confirm } from "../ui/Confirm.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert } from "../ui/State.tsx";
import { Text } from "../ui/Text.tsx";

/** Everything the coach remembers, to read and to correct. */
export function Known() {
  const { data, error, reload } = useApi<Doc[]>("documents");
  const [archives, setArchives] = useState(false);
  const isArchive = (d: Doc) => !d.active || d.load === "search";
  const order = { always: 0, session: 1, search: 2 };
  // The goal and where they are stand in Me, what they eat in Nutrition.
  const elsewhere = new Set(["goal", "assessment", "nutrition"].map((kind) => data?.findLast((d) => d.active && d.kind.toLowerCase() === kind)?.id));
  const listed = (data ?? []).filter((d) => !elsewhere.has(d.id) && d.kind.toLowerCase() !== "look_back");
  const shown = listed.filter((d) => archives || !isArchive(d)).sort((a, b) => order[a.load] - order[b.load] || a.id - b.id);
  const hidden = listed.filter(isArchive).length;
  return (
    <>
      <a className="back" href="#me"><Icon name="back" />{t.tabs.me}</a>
      <header><h1>{t.traits.title}</h1></header>
      <Traits />
      <Alert>{error}</Alert>
      {shown.length > 0 && (
        <>
          <h2 className="group">{t.coach_knows}</h2>
          <section className="documents">{shown.map((d) => <Document key={d.id} doc={d} onChange={reload} />)}</section>
          <p className="note">{t.you_can_correct}</p>
        </>
      )}
      {hidden > 0 && !archives && <button className="wide" onClick={() => setArchives(true)}>{t.see_archives(hidden)}</button>}
    </>
  );
}

/** The kinds the coach always uses have a name in each language. */
const kindName = (kind: string) => capital((t.kinds as Record<string, string>)[kind.toLowerCase()] ?? kind);

function Document({ doc, onChange }: { doc: Doc; onChange: () => void }) {
  return (
    <details>
      <summary><span><b>{doc.title}</b><span className="note">{kindName(doc.kind)}</span></span><Icon name="next" /></summary>
      <Correctable doc={doc} onChange={onChange}>
        <Confirm label={t.delete} question={t.delete_document(doc.title)} onConfirm={() => api("forget", { method: "POST", body: { notes: [doc.id] } }).then(onChange)} />
      </Correctable>
    </details>
  );
}

/** A text of the coach, with who wrote it and when. */
export function Correctable({ doc, ...rest }: { doc: Doc; onChange: () => void; children?: ReactNode; brief?: true }) {
  const about = [t.updated(shortDay(doc.updated_at.slice(0, 10)), doc.author === "person"), doc.review_on && t.review_on(shortDay(doc.review_on))].filter(Boolean).join(". ");
  return <Editable name={doc.title} text={doc.body} about={about} change={(text) => ({ notes: [{ id: doc.id, text }] })} {...rest} />;
}

/** A text the person can correct where they read it. `change`: what to save for its new words. */
export function Editable({ name, text, about, change, onChange, children, brief }: { name: string; text: string; about?: string; change: (text: string) => object; onChange: () => void; children?: ReactNode; /** Shows its first paragraph, the rest on demand. */ brief?: true }) {
  const [whole, setWhole] = useState(!brief);
  const first = text.trim().split(/\n\s*\n/)[0]!;
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const save = () =>
    api("save", { method: "POST", body: change(draft!) }).then(
      () => (setDraft(null), setError(""), onChange()),
      (e: Error) => setError(e.message),
    );
  if (draft === null)
    return (
      <>
        <Text>{whole ? text : first}</Text>
        <p className="note below">
          {!whole && first.length < text.trim().length && <><button className="inline" onClick={() => setWhole(true)}>{t.read_on}</button>{" · "}</>}
          {about}
          {!children && <>{about && " · "}<button className="inline" onClick={() => setDraft(text)}>{t.correct}</button></>}
        </p>
        {children && <div className="actions"><button onClick={() => setDraft(text)}>{t.correct}</button>{children}</div>}
      </>
    );
  return (
    <>
      <textarea aria-label={name} value={draft} rows={Math.min(24, draft.split("\n").length + 4)} onChange={(e) => setDraft(e.target.value)} />
      <Alert>{error}</Alert>
      <div className="actions">
        <button className="primary" onClick={save}>{t.save}</button>
        <button onClick={() => setDraft(null)}>{t.cancel}</button>
      </div>
    </>
  );
}
