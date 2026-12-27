import { type FormEvent, useState } from "react";
import type { Trait } from "../../server/data/model.ts";
import { api, capital, shortDay, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Confirm } from "../ui/Confirm.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Alert } from "../ui/State.tsx";

/** Whatever the conversation taught the coach about the person, under the names it chose. */
export function Traits() {
  const { data, error, reload } = useApi<Trait[]>("traits");
  if (!data?.length) return <Alert>{error}</Alert>;
  const topics = [...Map.groupBy(data, (x) => x.topic)].sort(([a], [b]) => Number(b === "") - Number(a === ""));
  return (
    <>
      {topics.map(([topic, traits]) => (
        <section key={topic} className="documents traits">
          {topic && <h3>{capital(topic)}</h3>}
          {traits.map((x) => <Row key={x.id} trait={x} onChange={reload} />)}
        </section>
      ))}
      <p className="note">{t.traits.note}</p>
    </>
  );
}

function Row({ trait, onChange }: { trait: Trait; onChange: () => void }) {
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const save = (change: { text: string } | { remove: true }) =>
    api("save", { method: "POST", body: { notes: [{ id: trait.id, ...change }] } }).then(() => (setOpen(false), setError(""), onChange()));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save({ text: String(new FormData(event.currentTarget).get("value")) }).catch((e: Error) => setError(e.message));
  };
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><span><span className="note">{capital(trait.name)}</span><b>{capital(trait.value)}</b></span><Icon name="next" /></summary>
      {open && (
        <>
          <form id={`trait-${trait.id}`} onSubmit={submit}>
            <textarea name="value" aria-label={trait.name} defaultValue={trait.value} rows={Math.min(8, Math.ceil(trait.value.length / 34))} maxLength={2000} required />
          </form>
          <Alert>{error}</Alert>
          <p className="note below">{t.updated(shortDay(trait.at.slice(0, 10)), trait.author === "person")}</p>
          <div className="actions">
            <button className="primary" form={`trait-${trait.id}`}>{t.save}</button>
            <Confirm label={t.delete} question={t.traits.delete(trait.name)} onConfirm={() => save({ remove: true })} />
          </div>
        </>
      )}
    </details>
  );
}
