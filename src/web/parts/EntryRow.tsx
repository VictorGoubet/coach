import type { Carded } from "../../server/data/model.ts";
import { isMeal } from "../../server/data/vocabulary.ts";
import { capital, shortWeekday, spoken } from "../lib/client.ts";
import { plain, says } from "../lib/words.ts";
import { Icon } from "../ui/Icon.tsx";

/** One thing told, the same line on every screen. `dated` where the days are mixed. The rest of it opens. */
export function EntryRow({ entry: e, dated = false, photo }: { entry: Carded; dated?: boolean; photo?: number | undefined }) {
  const about = [e.type && !says(e.name, e.type) && capital(e.type), !dated && e.time, ...e.card.map((m) => (m.unit === "g" ? `${spoken(m)} ${m.name}` : spoken(m))), plain(e.text)].filter(Boolean).join(" · ");
  return (
    <a href={`#entry-${e.id}`}>
      {dated ? <time dateTime={e.day}><b>{Number(e.day.slice(8))}</b>{shortWeekday(e.day)}</time> : photo ? <img src={`/api/photos/${photo}/file`} alt="" /> : <i><Icon name={isMeal(e) ? "nutrition" : e.measures.length ? "trends" : "known"} /></i>}
      <span><b>{e.name}</b>{about && <span className="note">{about}</span>}</span>
      <Icon name="next" />
    </a>
  );
}
