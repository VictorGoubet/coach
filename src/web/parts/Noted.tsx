import type { Carded } from "../../server/data/model.ts";
import { capital, spoken } from "../lib/client.ts";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";

const EFFORT = ["min", "h", "km", "m"];

/** One thing noted, in a line or two. The rest of the words opens under it. */
export function Noted({ entry: e, photos = [], meal = false }: { entry: Carded; photos?: number[]; meal?: boolean }) {
  const icon = meal ? "nutrition" : e.measures.some((m) => EFFORT.includes(m.unit)) ? "check" : e.measures.length ? "trends" : "known";
  const line = (
    <>
      {photos.length ? <img src={`/api/photos/${photos[0]}/file`} alt="" /> : <i><Icon name={icon} /></i>}
      <span><span className="note">{[capital(e.type), e.time].filter(Boolean).join(" · ")}</span><b>{e.title}</b>{e.card.length > 0 && <span className="figures-line">{(meal ? e.card.slice(0, 2) : e.card).map((m) => (meal && m.unit === "g" ? `${spoken(m)} ${m.name}` : spoken(m))).join(" · ")}</span>}</span>
    </>
  );
  return e.text ? <details><summary>{line}<Icon name="next" /></summary><Text>{e.text}</Text></details> : <div>{line}</div>;
}
