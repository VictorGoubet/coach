import { useState } from "react";
import type { Week, WeekItem } from "../server/session.ts";
import { api, useApi } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { t } from "./language.ts";
import { DayMark, dayNumber, daysIn, linkTo, place } from "./Program.tsx";

/** What puts it back where it was: another day, or only in the program. */
export type Taken = { id: number; start: string; end: string } | { id: number } | null;

/** Free within the week, and a day like this one suits it. */
export const meant = (x: WeekItem, today: string) => x.open && x.start !== x.end && x.start <= today && x.end >= today && (!daysIn(x).length || daysIn(x).includes(dayNumber(today)));

/** Nothing to do today: what is left of the week, to take now. Folded unless `inFull`. */
export function Choose({ more, quiet, inFull, onTake }: { /** Something was done today already. */ more: boolean; /** Nothing else says what today is. */ quiet: boolean; inFull: boolean; onTake: (taken: Taken) => void }) {
  const { data } = useApi<Week>("week");
  const [error, setError] = useState("");
  if (!data) return null;
  const { today } = data;
  // Meant for a day like today first, optional last.
  const rank = (x: WeekItem) => (meant(x, today) ? 0 : 1) + (x.silence === "optional" ? 2 : 0);
  const items = data.items.filter((x) => x.open).toSorted((a, b) => rank(a) - rank(b) || place(a) - place(b));
  const take = async ({ id, title, type, silence, start, end }: WeekItem) => {
    const item = id === null ? { title, type: type || title, silence, start: today } : { id, start: today, end: today };
    try {
      const saved = await api<{ planned: number[] }>("save", { method: "POST", body: { planned: [item] } });
      onTake(id === null ? { id: saved.planned[0]! } : { id, start, end });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const list = (
    <>
      {error && <p className="alert">{error}</p>}
      <div className="sessions choices">
        {items.map((x) => (
          <div key={`${x.number} ${x.id} ${x.start}`}>
            <a href={linkTo(x)}>
              <DayMark days={daysIn(x)} />
              <span><b>{x.title}</b><span className="note">{[x.silence === "optional" && t.program.optional, x.agreed?.group, x.agreed?.duration].filter(Boolean).join(" · ")}</span></span>
            </a>
            <button className="take" aria-label={t.day.take_named(x.title)} onClick={() => take(x)}>{t.day.take}</button>
          </div>
        ))}
      </div>
    </>
  );
  return (
    <>
      {quiet && !more && <article><h2>{inFull ? t.day.free : t.day.rest}</h2><p className="note">{inFull ? t.day.choose : t.day.rest_note}</p>{inFull && list}</article>}
      {!inFull && items.length > 0 && <article><details><summary className="open">{more ? t.day.more : t.day.anyway}<Icon name="next" /></summary>{list}</details></article>}
    </>
  );
}
