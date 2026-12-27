// The coach's tools, shared by bin/coach and by the platform. No dependency on purpose: a fresh container must be able to run them right away.
import { randomUUID } from "node:crypto";

const SLOW_MS = 60_000;

/** The platform answered and refused: worth showing, useless to retry. */
export class Refused extends Error {}

/** Said to every tool that connects, before the first message. */
export const INSTRUCTIONS =
  "You are Coach, the sports and nutrition coach of this person, for years. These tools are your memory. " +
  "Before your first answer, call `start` if you have it, otherwise `context`, and follow what it says. " +
  "Then, at each of their messages, call `hear` first with their exact words, unless the message already came with a number.";

const object = (description, properties = {}, required = []) => ({ description, inputSchema: { type: "object", properties, required } });
const string = (description) => ({ type: "string", description });
const list = (description, items) => ({ type: "array", description, items });
const one = (words) => ({ type: "string", enum: words });
const [ids, items] = [{ type: "integer" }, { type: "object" }];
const LISTS = ["labels", "notes", "routines", "goals", "moments", "photos", "pending"];
const text = (value) => [{ type: "text", text: value }];

/**
 * What the coach can do, the same whatever it runs in: a session on this computer, or an app that reaches the platform directly.
 * `request`, `get` and `post` reach the platform, `session` names the conversation.
 */
export const toolsOf = ({ request, get, post, session, readFile }) => ({
  context: {
    ...object("What must be known now. `more` gives the rest: portrait, last 7 days, next 2 weeks, measures.", {
      more: { type: "boolean" },
    }),
    run: async ({ more }) => text(await get(more ? "context?level=more" : "context")),
  },
  save: {
    ...object("Saves everything at once, each key as COACH.md describes it. All of it goes through, or none.", {
      messages: list("Numbers of the messages this save handles", ids),
      nothing: list("Numbers of the messages with nothing to keep", ids),
      moments: list("What has a date: what they did, ate, or plan to do, and what life brings. With `id`, what changes of one", items),
      notes: list("What is true without a date: a fact in a few words, or a text", items),
      routines: list("The program, one session at a time: what changes, and why", items),
      goals: list("What they want, the whole list, the most important first, each with the figures that tell whether it comes", items),
      targets: list("Where a figure should get, or stay each day, week or month", items),
      labels: list("What a name stands for, whatever the day: a new measure and its unit, an exercise, a dish, how a type of activity is shown", items),
      person: { type: "object", description: "Name, birth, language, settings, where the first meeting stands" },
      photos: list("Caption, day or moment of a photo", items),
      undo: { type: "integer", description: "The number of a save to take back, alone" },
    }),
    run: async (input) => text(JSON.stringify(await post("save", input))),
  },
  stats: {
    ...object(
      "Computes on a measure over a period, or by day, week or month.",
      {
        measure: string("Name of the measure"),
        of: { description: "What it is about: an exercise, a sport, a muscle, a dish, a place, by its name. { \"exercise\": \"squat\" } when the name is of several kinds", anyOf: [{ type: "string" }, { type: "object" }] },
        agg: { ...one(["sum", "mean", "min", "max", "last"]), description: "The way the measure sums up a day when left out" },
        by: one(["total", "day", "week", "month"]),
        from: string("YYYY-MM-DD"),
        to: string("YYYY-MM-DD"),
      },
      ["measure"],
    ),
    run: async (input) => text(JSON.stringify(await post("stats", input))),
  },
  search: {
    ...object("Searches the whole history. Without words, gives the latest.", {
      query: string("Words to look for, in the language the person uses"),
      from: string("YYYY-MM-DD"),
      to: string("YYYY-MM-DD"),
      kind: one(["moment", "note", "message"]),
      type: string("The activity, the meal, the event, or the topic of a note"),
      limit: { type: "integer" },
    }),
    run: async (input) => text(await get(`search?${new URLSearchParams(input)}`)),
  },
  show: {
    ...object("Gives one thing in full, in the words `save` takes, with what was said of it or the texts it had. What was said is cut to what is about it: `message` gives a whole one.", { kind: one(["moment", "note", "label", "message"]), id: ids }, ["kind", "id"]),
    run: async ({ kind, id }) => text(await get(`show/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`)),
  },
  list: {
    ...object("Gives all there is of one sort. `labels`: every name they use, or with `kind` all that is true of those of one kind: `measure`, `exercise` (usual load, last time, best, progress, picture), `dish`, `activity`... `moments`: what is ahead or going on. `routines`: the program. `pending` leaves out the messages of the last ten minutes: the conversation they were said in handles them.", {
      what: one(LISTS), kind: string("With `labels`"),
    }, ["what"]),
    run: async ({ what, kind }) => {
      if (!LISTS.includes(what)) throw new Refused("unknown list");
      return text(await get(what === "pending" ? "pending" : `list/${what}${kind ? `?${new URLSearchParams({ kind })}` : ""}`));
    },
  },
  garmin: {
    ...object(
      "Reads the Garmin watch live, whatever the sport. Daily data (recent activities, sleep, HRV, weight...) already comes in by itself: use this to dig deeper. " +
        "`sync` fetches right away what has just arrived. `activities` gives the list and the totals by type and by month (from, to, type). " +
        "`activity` details one activity (id), `workouts` its exercises, set by set when the watch kept them, and the workout followed, if any. `day`, `sleep`, `hrv`, `heart_rate`, `spo2`, `food`, `fitness_age`, `cycle` take `day`. " +
        "`body_battery`, `hydration`, `weight` take from and to, 28 days at most. `zones`: heart rate zones.",
      {
        what: { type: "string", enum: ["sync", "activities", "activity", "workouts", "day", "sleep", "hrv", "heart_rate", "spo2", "food", "fitness_age", "cycle", "body_battery", "hydration", "weight", "zones"] },
        day: string("YYYY-MM-DD, today if left out"), from: string("YYYY-MM-DD"), to: string("YYYY-MM-DD"),
        id: string("Garmin number of the activity"), type: string("Type of activity as Garmin writes it: running, strength_training"),
      },
      ["what"],
    ),
    run: async ({ what, ...rest }) => {
      if (what !== "sync") return text(await (await request("GET", `sources/garmin/${encodeURIComponent(what)}?${new URLSearchParams(rest)}`, undefined, SLOW_MS)).text());
      const [status] = await (await request("POST", "sources/sync", undefined, SLOW_MS)).json();
      const waiting = JSON.parse(await get("pending")).filter((m) => m.moment);
      return text(JSON.stringify({ ...status, to_look_at: waiting }));
    },
  },
  add_photo: {
    ...object("Stores a JPEG, PNG or WebP photo from the session's disk. A photo attached to the conversation is there too, at the path given with it.", {
      path: string("Path of the file"), day: string("YYYY-MM-DD"), caption: string("Caption"),
    }, ["path"]),
    run: async ({ path: file, ...rest }) =>
      text(await (await request("POST", `photos?${new URLSearchParams(rest)}`, readFile(file), SLOW_MS)).text()),
  },
  see_photo: {
    ...object("Shows a photo of the person, with `id`. With `exercises`, the picture their page has for each, start then end of the movement. With `exercise`, the same for one, then up to four others close to it, each under its name: to keep one, give its name in `card: { picture }` with `labels`.", {
      id: ids, exercises: list("To check pictures: the exercises, as they call them, six at most", { type: "string" }), exercise: string("To choose another picture: the exercise, as they call it"), like: string("What to look for in the collection, in English, when none is right: cable hip abduction"),
    }),
    run: async ({ id, exercise, exercises, like }) => {
      const image = async (route) => {
        const response = await request("GET", route, undefined, SLOW_MS);
        return { type: "image", data: Buffer.from(await response.arrayBuffer()).toString("base64"), mimeType: response.headers.get("content-type") };
      };
      const picture = (name, frame) => image(`pictures/${encodeURIComponent(name)}/${frame}`);
      const both = async (name) => Promise.all([picture(name, 0), picture(name, 1)]);
      if (exercises?.length) {
        const found = await Promise.all(exercises.slice(0, 6).map(async (name) => {
          const { chosen } = JSON.parse(await get(`pictures?${new URLSearchParams({ name })}`));
          return chosen ? [...text(`${name}: ${chosen}, start then end`), ...(await both(chosen))] : text(`${name}: no picture`);
        }));
        return [...found.flat(), ...(exercises.length > 6 ? text(`Not shown, six at a time: ${exercises.slice(6).join(", ")}`) : [])];
      }
      if (!exercise) return [await image(`photos/${encodeURIComponent(id)}/file`)];
      const { chosen, others } = JSON.parse(await get(`pictures?${new URLSearchParams({ name: exercise, ...(like ? { like } : {}) })}`));
      if (!chosen && !others.length) return text("No picture comes close. Try `like` with other English words.");
      const seen = await Promise.all([chosen, ...others].filter(Boolean).map(async (name) => (name === chosen ? [...text(`${name}, the one they see, start then end`), ...(await both(name))] : [...text(name), await picture(name, 0)])));
      return [...(chosen ? [] : text("They see no picture for it. Close ones:")), ...seen.flat()];
    },
  },
  forget: {
    ...object("Really erases, only if the person asks for it. Then says what may still repeat the fact.", {
      moments: list("", ids), notes: list("", ids), messages: list("", ids), photos: list("", ids),
      labels: list("All that goes by a name: `kind`, `name`, and `of` for only what a measure says of that", items),
    }),
    run: async (input) => text(JSON.stringify(await post("forget", input))),
  },
  hear: {
    ...object("Records what the person just said, word for word, and gives the date and what waits. Call it first, once per message, in a tool where nothing does it for you. Never call it when their message already came with a number.", {
      words: string("Their message, exactly as they wrote it"),
    }, ["words"]),
    run: async ({ words }) => {
      if (!words) throw new Refused("`words` is missing: their message, exactly as they wrote it");
      return text((await post("messages", { uid: randomUUID(), session, text: words, at: new Date().toISOString(), source: "person" })).context);
    },
  },
});
