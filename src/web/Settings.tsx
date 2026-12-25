import { type FormEvent, useState } from "react";
import { LANGUAGES, LANGUAGE_CODES, type Language } from "../languages/index.ts";
import type { PageData } from "../server/page.ts";
import { api, shortDay, useApi } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { language, setLanguage, t } from "./language.ts";
import { Reminders } from "./Reminders.tsx";
import { Sources } from "./Sources.tsx";
import { Talk } from "./Start.tsx";
import type { Person } from "../server/model.ts";

export function Settings({ onSignOut }: { onSignOut: () => void }) {
  const page = useApi<PageData>("page").data;
  const { data: person, reload } = useApi<Person>("person");
  const [error, setError] = useState("");
  const change = (next: Partial<Person>) => api("save", { method: "POST", body: { person: next } }).then(() => (setError(""), reload()), (e: Error) => setError(e.message));
  return (
    <>
      <a className="back" href="#me"><Icon name="back" />{t.tabs.me}</a>
      <header><h1>{t.settings}</h1></header>
      {error && <p className="alert">{error}</p>}
      <Talk />
      <Sources />
      <Reminders />
      <h2 className="group">{t.about_you.title}</h2>
      {person && (
        <>
          <section><AboutYou person={person} onSaved={reload} /></section>
          <section className="documents">
            <label className="line">{t.about_you.show_body}<input type="checkbox" checked={person.body} onChange={(e) => change({ body: e.target.checked })} /></label>
          </section>
          <p className="note">{t.about_you.show_body_note}</p>
          <section className="documents">
            <label className="line">{t.about_you.watch}<input type="checkbox" checked={person.watch === "sport"} onChange={(e) => change({ watch: e.target.checked ? "sport" : "always" })} /></label>
          </section>
          <p className="note">{t.about_you.watch_note}</p>
          <section className="documents">
            <label className="line">{t.about_you.watch_exercises}<input type="checkbox" checked={person.watch_exercises} onChange={(e) => change({ watch_exercises: e.target.checked })} /></label>
          </section>
          <p className="note">{t.about_you.watch_exercises_note}</p>
        </>
      )}
      <section className="documents">
        <label className="line">
          {t.language}
          <select value={language} onChange={(e) => { const next = e.target.value as Language; change({ language: next }).then(() => setLanguage(next)); }}>
            {LANGUAGE_CODES.map((code) => <option key={code} value={code} lang={code}>{LANGUAGES[code].name}</option>)}
          </select>
        </label>
      </section>
      <p className="note">{t.language_note}</p>
      <h2 className="group">{t.your_data}</h2>
      <section className="documents">
        {page && <p className="line">{t.last_copy} <span>{page.last_backup ? shortDay(page.last_backup.slice(0, 10)) : t.no_copy}</span></p>}
        <a className="line" href="/api/export" download>{t.download}</a>
        <button className="line" onClick={() => api("logout", { method: "POST" }).finally(onSignOut)}>{t.sign_out}</button>
      </section>
    </>
  );
}

/** What the norms depend on. Nothing else uses it. */
export function AboutYou({ person, onSaved }: { person: Pick<Person, "born" | "sex" | "height">; onSaved: () => void }) {
  const [state, setState] = useState<{ error?: string; saved?: boolean }>({});
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const said = (name: string) => String(form.get(name) ?? "") || null;
    const height = said("height");
    api("save", { method: "POST", body: { person: { born: said("born"), sex: said("sex"), height: height && Number(height) } } })
      .then(() => (setState({ saved: true }), onSaved()), (e: Error) => setState({ error: e.message }));
  };
  return (
    <form className="about" onSubmit={submit} onChange={() => setState({})}>
      <label>{t.about_you.born}<input type="date" name="born" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} defaultValue={person.born ?? ""} /></label>
      <label>
        {t.about_you.sex}
        <select name="sex" defaultValue={person.sex ?? ""}>
          <option value="">{t.about_you.unsaid}</option>
          <option value="female">{t.about_you.female}</option>
          <option value="male">{t.about_you.male}</option>
        </select>
      </label>
      <label>{t.about_you.height}<input type="number" name="height" inputMode="decimal" min="80" max="250" step="0.5" defaultValue={person.height ?? ""} /></label>
      {state.error && <p className="alert">{state.error}</p>}
      <div className="actions"><button className="primary">{state.saved ? t.about_you.saved : t.save}</button></div>
    </form>
  );
}
