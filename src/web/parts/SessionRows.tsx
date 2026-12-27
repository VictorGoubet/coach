import type { AgreedSession, Carded, Planned } from "../../server/data/model.ts";
import { dayNumber } from "../../server/time.ts";
import { possibleDays, stateOf } from "../../server/training/days.ts";
import { capital, shortWeekday, spoken, weekday } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { dayAt, isDone, isSession, linkTo } from "../lib/week.ts";
import { says } from "../lib/words.ts";
import { Icon } from "../ui/Icon.tsx";

/** `card`: the figures of what was done. */
type Shown = Planned & { card?: Carded["card"] };

/** Where it stands in the week: what is still to do is not behind. What has fewer days to choose from comes first. */
const rank = (x: Shown, monday: string, today: string) => {
  const days = possibleDays(x, monday);
  const left = stateOf(x, today) === "planned" ? days.filter((day) => day >= today) : [];
  return days.length === 7 ? 99 : dayNumber((left[0] ?? days[0])!) * 10 + days.length;
};
/** The same thing to do several times over the same days is one line. */
const sameAs = (x: Shown) => (x.start === x.end ? String(x.id) : [x.title, x.start, x.end, x.state, x.why].join("|"));

/** The sessions of a week, the same line on every screen. `mark` circles today. */
export function SessionRows({ items, monday, today, mark = false }: { items: Shown[]; monday: string; today: string; mark?: boolean }) {
  const sorted = items.toSorted((a, b) => rank(a, monday, today) - rank(b, monday, today));
  return [...Map.groupBy(sorted, sameAs)].map(([key, same]) => <Row key={key} item={same[0]!} times={same.length} monday={monday} today={today} mark={mark} />);
}

export const about = (s: Pick<AgreedSession, "title" | "type" | "optional" | "when" | "duration" | "times">, size: number) =>
  [s.optional && t.program.optional, s.type && !says(s.title, s.type) && capital(s.type), !s.optional && s.when, s.duration, size > 3 && t.session.size(size), s.times && s.times > 1 && t.program.times(s.times)].filter(Boolean).join(" · ");

export const ANY = [1, 2, 3, 4, 5, 6, 7];

/** `choice`: one of these days, not all of them. */
export function DayMark({ days, choice }: { days: number[]; choice: boolean }) {
  const names = days.map((d) => shortWeekday(dayAt(d)).replace(".", ""));
  const lines = days.length < 4 ? names.map((name, i) => (choice && i ? `${t.program.or.trim()} ${name}` : name)) : choice ? [names[0]!, `${t.week.to} ${names.at(-1)}`] : [`${days.length}×`];
  return <i className="day" aria-hidden="true">{lines.map((x) => <span key={x}>{x}</span>)}</i>;
}

/** The days to choose from, in words, when there are too many for the mark. */
const whenOf = (days: number[]) => {
  const names = days.map((d) => weekday(dayAt(d)));
  return days.length === 7 ? t.week.any_day : days.length > 3 && capital(names.slice(0, -1).join(", ") + t.program.or + names.at(-1));
};

function Row({ item, times, monday, today, mark }: { item: Shown; times: number; monday: string; today: string; mark: boolean }) {
  const { title, type, agreed } = item;
  const state = stateOf(item, today);
  const done = isDone(item);
  const figures = item.card?.map(spoken) ?? [];
  const missed = state === "missed";
  const optional = !done && !missed && isSession(item) && item.optional;
  const said = (state === "assumed" || state === "missed" || state === "unknown") && capital(t.states[state]);
  const possible = possibleDays(item, monday);
  const days = possible.map(dayNumber);
  const now = mark && possible.includes(today) && (possible.length === 1 || state === "planned");
  return (
    <div className={done ? "done" : missed ? "off" : undefined}>
      <a href={linkTo(item)} aria-current={now ? "date" : undefined}>
        <DayMark days={days} choice />
        <span>
          <b>{title}</b>
          {(said || item.why) && <span className={item.why ? "changed" : "note"}>{[said, item.why].filter(Boolean).join(" · ")}</span>}
          <span className="note">{(figures.length ? figures : [!done && !missed && !agreed?.when && whenOf(days), times > 1 && t.week.times(times), about({ ...agreed, title, type: isSession(item) ? type : "", optional, duration: item.duration ?? undefined, when: done || missed ? undefined : agreed?.when }, item.exercises.length)]).filter(Boolean).join(" · ")}</span>
        </span>
        <Icon name="next" />
      </a>
    </div>
  );
}
