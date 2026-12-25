// The coach's tools, shared by bin/coach and by the platform. No dependency on purpose: a fresh container must be able to run them right away.
import { randomUUID } from "node:crypto";

export const SLOW_MS = 60_000;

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
const [ids, items] = [{ type: "integer" }, { type: "object" }];
const kinds = { type: "string", enum: ["entry", "planned", "document", "message", "event"] };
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
    ...object("Saves everything at once. The content of each key is described in COACH.md. All of it goes through, or none.", {
      messages: list("Numbers of the messages this save handles", ids),
      nothing: list("Numbers of the messages with nothing to keep", ids),
      person: items,
      measures: list("New measures to follow", items),
      entries: list("What happened", items),
      planned: list("What is planned, or changes to it", items),
      documents: list("What is true today", items),
      events: list("What life brings: a trip, a party, an illness, a loss, with what it does to the sessions", items),
      exercises: list("Exercises a watch got wrong, or missed, in an entry", items),
      adjust: list("One exercise changed, removed or added, in the program or for one day, or one session of the program changed", items),
      exercise_cards: list("What is true of an exercise whatever the session", items),
      dishes: list("What a dish they often eat is worth, for one portion", items),
      coverage: list("Complete or partial days of a domain", items),
      views: list("Tracking page", items),
      remove_views: list("Views to remove", ids),
      layouts: list("How each type of activity is shown", items),
      targets: list("Where measures should get", items),
      goals: list("What they want, the whole list, the most important first, each with the measures that tell whether it comes", items),
      program: { type: "object", description: "What was agreed: the parts that change, and why" },
      traits: list("What is true of the person and is not a figure to follow", items),
      photos: list("Caption, day or entry of a photo", items),
      merge_measures: list("Duplicate measures", items),
    }),
    run: async (input) => text(JSON.stringify(await post("save", input))),
  },
  stats: {
    ...object(
      "Computes on a measure: sum, mean, minimum, maximum or last value, over a period or by day, week or month.",
      {
        name: string("Name of the measure"),
        subject: string("Subject of the measure, if it has one"),
        type: string("Only what this type of activity gave"),
        agg: { type: "string", enum: ["sum", "mean", "min", "max", "last"] },
        by: { type: "string", enum: ["total", "day", "week", "month"] },
        from: string("YYYY-MM-DD"),
        to: string("YYYY-MM-DD"),
      },
      ["name", "agg"],
    ),
    run: async (input) => text(JSON.stringify(await post("stats", input))),
  },
  search: {
    ...object("Searches the whole history. Without words, gives the latest.", {
      query: string("Words to look for, in the language the person uses"),
      from: string("YYYY-MM-DD"),
      to: string("YYYY-MM-DD"),
      kind: kinds,
      type: string("Type chosen when saving"),
      limit: { type: "integer" },
    }),
    run: async (input) => text(await get(`search?${new URLSearchParams(input)}`)),
  },
  show: {
    ...object("Gives one item in full, with what was said of it or the older versions. The words are extracts: `message` gives a whole one.", { kind: kinds, id: ids }, ["kind", "id"]),
    run: async ({ kind, id }) => text(await get(`show/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`)),
  },
  list: {
    ...object("Gives the full list of documents, events of their life, measures followed (subject: number), pending messages, photos, traits, the program, the dishes, or the card of each exercise (usual load, last time, best, progress, name of its picture). `pending` leaves out the messages of the last ten minutes: the conversation they were said in handles them.", {
      what: { type: "string", enum: ["dishes", "documents", "events", "exercises", "measures", "pending", "photos", "program", "traits"] },
    }, ["what"]),
    run: async ({ what }) => {
      if (!["dishes", "documents", "events", "exercises", "measures", "pending", "photos", "program", "traits"].includes(what)) throw new Refused("unknown list");
      return text(await get(what === "measures" ? "measures?by=name" : what));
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
      const waiting = JSON.parse(await get("pending")).filter((m) => m.source === "watch");
      return text(JSON.stringify({ ...status, activities_to_file: waiting.map(({ id, text }) => ({ message: id, text })) }));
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
    ...object("Shows a photo of the person, with `id`. With `exercises`, the picture their page has for each, start then end of the movement. With `exercise`, the same for one, then up to four others close to it, each under its name: to keep one, give its name in `picture` with `exercise_cards`.", {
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
      entries: list("", ids), messages: list("", ids), documents: list("", ids),
      planned: list("", ids), events: list("", ids), photos: list("", ids), measures: list("", ids),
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
