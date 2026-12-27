import { type FormEvent, useState } from "react";
import { api } from "../lib/client.ts";
import { language, t } from "../lib/language.ts";
import { Icon } from "../ui/Icon.tsx";
import { Alert } from "../ui/State.tsx";

/** Where a password is typed, for the first time or not. */
function PasswordForm({ title, note, label, button, isNew = false, send, onDone }: { title: string; note?: string; label: string; button: string; isNew?: boolean; send: (password: FormDataEntryValue | null) => Promise<unknown>; onDone: () => void }) {
  const [error, setError] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    send(new FormData(event.currentTarget).get("password")).then(onDone, (e: Error) => setError(e.message));
  };
  return (
    <form className="login" onSubmit={submit}>
      <img src="/icon.svg" alt="" width="72" height="72" />
      <h1>{title}</h1>
      {note && <p className="note">{note}</p>}
      <input type="text" name="username" autoComplete="username" value="coach" readOnly hidden />
      <input type="password" name="password" minLength={isNew ? 12 : undefined} placeholder={label} aria-label={label} autoComplete={isNew ? "new-password" : "current-password"} required autoFocus />
      <Alert>{error}</Alert>
      <button className="primary">{button}</button>
    </form>
  );
}

export function Login({ onDone }: { onDone: () => void }) {
  return <PasswordForm title="Coach" label={t.password} button={t.enter} onDone={onDone} send={(password) => api("login", { method: "POST", body: { password } })} />;
}

/** The first visit, from the link that works once. */
export function ChoosePassword({ code, onDone }: { code: string; onDone: () => void }) {
  const person = { language, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  return (
    <PasswordForm
      title={t.start.title} note={t.start.choose} label={t.start.password} button={t.start.go} isNew onDone={onDone}
      send={(password) => api("start", { method: "POST", body: { code, password, person } })}
    />
  );
}

/** What Today shows until the first conversation. */
export function Welcome() {
  return (
    <>
      <header><p>Coach</p><h1>{t.start.title}</h1></header>
      <section className="hero"><article className="hello">
        <h2>{t.start.hello}</h2>
        <p>{t.start.how}</p>
      </article></section>
      <section className="documents">
        <a className="line" href="#settings">{t.start.phone}<Icon name="next" /></a>
        <a className="line" href="#settings">{t.start.watch}<Icon name="next" /></a>
      </section>
      <p className="note">{t.start.fills}</p>
    </>
  );
}

/** How to talk to the coach from an app, step by step. The key is only for who types the password again. */
export function Talk({ open }: { open: boolean | undefined }) {
  const [{ key, error }, setState] = useState<{ key?: string; error?: string }>({});
  const [copied, setCopied] = useState("");
  const { steps } = t.talk;
  const copy = (step: keyof typeof steps, value: string) => (
    <div className="actions"><button onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(step), () => {})}>{copied === step ? t.talk.copied : steps[step].copy}</button></div>
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    api<{ key: string }>("key", { method: "POST", body: { password: new FormData(event.currentTarget).get("password") } }).then(setState, (e: Error) => setState({ error: e.message }));
  };
  return (
    <>
      <h2 className="group">{t.talk.title}</h2>
      <section className="documents">
        <details open={open || undefined}>
          <summary>{t.talk.from_app}<Icon name="next" /></summary>
          <p className="note">{t.talk.why}</p>
          <ol className="steps">
            <li><a href="https://claude.ai" target="_blank" rel="noreferrer">{steps.address.open}</a>{steps.address.then}{copy("address", `${location.origin}/mcp`)}</li>
            <li>
              {steps.key.then}
              {key ? copy("key", key) : (
                <form onSubmit={submit}>
                  <input type="password" name="password" autoComplete="current-password" placeholder={t.password} aria-label={t.password} required />
                  <Alert>{error}</Alert>
                  <div className="actions"><button>{t.talk.show}</button></div>
                </form>
              )}
            </li>
            <li>{steps.sentence.then}{copy("sentence", t.talk.sentence)}</li>
          </ol>
          <p className="note">{t.talk.note}</p>
        </details>
      </section>
    </>
  );
}
