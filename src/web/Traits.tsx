import { type FormEvent, useState } from "react";
import type { Trait } from "../server/store.ts";
import { api, capital, shortDay, useApi } from "./client.ts";
import { Confirm } from "./Confirm.tsx";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";

/** Whatever the conversation taught the coach about the person, under the names it chose. */
export function Traits() {
  const { data, error, reload } = useApi<Trait[]>("traits");
  if (!data?.length) return error ? <p className="alert">{error}</p> : null;
  const topics = [...Map.groupBy(data, (x) => x.topic)].sort(([a], [b]) => Number(b === "") - Number(a === ""));
  return (
    <>
      <h2 className="group">{t.traits.title}</h2>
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
  const save = (value: string | null) =>
    api("save", { method: "POST", body: { traits: [{ name: trait.name, value }] } }).then(() => (setOpen(false), setError(""), onChange()));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save(String(new FormData(event.currentTarget).get("value"))).catch((e: Error) => setError(e.message));
  };
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><span><span className="note">{capital(trait.name)}</span><b>{capital(trait.value)}</b></span><Icon name="next" /></summary>
      {open && (
        <>
          <form id={`trait-${trait.id}`} onSubmit={submit}>
            <textarea name="value" aria-label={trait.name} defaultValue={trait.value} rows={Math.min(8, Math.ceil(trait.value.length / 34))} maxLength={2000} required />
          </form>
          {error && <p className="alert">{error}</p>}
          <p className="note below">{t.updated(shortDay(trait.at.slice(0, 10)), trait.author === "person")}</p>
          <div className="actions">
            <button className="primary" form={`trait-${trait.id}`}>{t.save}</button>
            <Confirm label={t.delete} question={t.traits.delete(trait.name)} onConfirm={() => save(null)} />
          </div>
        </>
      )}
    </details>
  );
}
