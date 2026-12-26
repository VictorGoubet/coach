import type { AgreedSession } from "../../server/data/model.ts";
import { addDays, dayNumber } from "../../server/time.ts";
import { possibleDays, stateOf } from "../../server/training/days.ts";
import type { Lived } from "../../server/training/done.ts";
import { capital, shortWeekday, spoken, weekday, weekdayDay } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { dayAt, isDone, linkTo } from "../lib/week.ts";
import { says } from "../lib/words.ts";
import { Icon } from "../ui/Icon.tsx";

/** Where it stands in the week: what is still to do is not behind. What has fewer days to choose from comes first. */
const rank = (x: Lived, monday: string, today: string) => {
  const days = possibleDays(x, monday);
  const left = stateOf(x, today) === "planned" ? days.filter((day) => day >= today) : [];
  return days.length === 7 ? 99 : dayNumber((left[0] ?? days[0])!) * 10 + days.length;
};
/** The same thing to do several times over the same days is one line. */
const sameAs = (x: Lived) => (x.start === x.end ? `${x.number} ${x.id} ${x.entry_id} ${x.start}` : [x.title, x.start, x.end, x.state, x.why].join("|"));

/** The sessions of a week, the same line on every screen. `mark` says where today is among them. */
export function SessionRows({ items, monday, today, mark = false }: { items: Lived[]; monday: string; today: string; mark?: boolean }) {
  const placed = items.map((item) => ({ item, at: rank(item, monday, today) })).toSorted((a, b) => a.at - b.at);
  const rows = [...Map.groupBy(placed, (x) => sameAs(x.item))].map(([key, same]) => ({ at: same[0]!.at, row: <Row key={key} item={same[0]!.item} times={same.length} monday={monday} today={today} /> }));
  if (!mark || today < monday || today > addDays(monday, 6)) return rows.map((x) => x.row);
  const past = rows.filter((x) => x.at < dayNumber(today) * 10);
  return [...past.map((x) => x.row), <p key="today" className="now"><b>{t.today}</b> {weekdayDay(today)}</p>, ...rows.slice(past.length).map((x) => x.row)];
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

function Row({ item, times, monday, today }: { item: Lived; times: number; monday: string; today: string }) {
  const { title, type, agreed } = item;
  const state = stateOf(item, today);
  const done = isDone(item);
  const figures = item.card?.map(spoken) ?? [];
  const missed = state === "not_done";
  const optional = !done && !missed && !item.note && item.silence === "optional";
  const said = (state === "supposed" || state === "not_done" || state === "unknown") && capital(t.states[state]);
  const days = possibleDays(item, monday).map(dayNumber);
  return (
    <div className={done ? "done" : missed ? "off" : undefined}>
      <a href={linkTo(item)}>
        <DayMark days={days} choice />
        <span>
          <b>{title}</b>
          {(said || item.why) && <span className={item.why ? "changed" : "note"}>{[said, item.why].filter(Boolean).join(" · ")}</span>}
          <span className="note">{(figures.length ? figures : [!done && !missed && !agreed?.when && whenOf(days), times > 1 && t.week.times(times), about({ ...agreed, title, type: item.note ? "" : type, optional, duration: item.duration ?? undefined, when: done || missed ? undefined : agreed?.when }, item.exercises.length)]).filter(Boolean).join(" · ")}</span>
        </span>
        <Icon name="next" />
      </a>
    </div>
  );
}
