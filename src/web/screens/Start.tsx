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

/** How an app reaches the coach. The key only shows to who types the password again. */
export function Talk() {
  const [{ key, error }, setState] = useState<{ key?: string; error?: string }>({});
  const [copied, setCopied] = useState("");
  const address = `${location.origin}/mcp`;
  const copy = (name: string, value: string) => navigator.clipboard.writeText(value).then(() => setCopied(name), () => {});
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    api<{ key: string }>("key", { method: "POST", body: { password: new FormData(event.currentTarget).get("password") } }).then(setState, (e: Error) => setState({ error: e.message }));
  };
  return (
    <>
      <h2 className="group">{t.talk.title}</h2>
      <section className="documents">
        <button className="line" onClick={() => copy("address", address)}>{t.talk.address}<span>{copied === "address" ? t.talk.copied : t.talk.copy}</span></button>
        <button className="line" onClick={() => copy("sentence", t.talk.sentence)}>{t.talk.instruction}<span>{copied === "sentence" ? t.talk.copied : t.talk.copy}</span></button>
        {key
          ? <button className="line" onClick={() => copy("key", key)}>{t.talk.key}<span>{copied === "key" ? t.talk.copied : t.talk.copy}</span></button>
          : (
            <details>
              <summary className="line">{t.talk.key}<Icon name="next" /></summary>
              <form className="about" onSubmit={submit}>
                <label>{t.password}<input type="password" name="password" autoComplete="current-password" required /></label>
                <Alert>{error}</Alert>
                <div className="actions"><button className="primary">{t.talk.show}</button></div>
              </form>
            </details>
          )}
      </section>
      <p className="note">{t.talk.note}</p>
    </>
  );
}
