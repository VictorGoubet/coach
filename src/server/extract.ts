import { indexable } from "./store.ts";

const WHOLE = 300;
const LONGEST = 500;
const OPENING = 200;

/** Long words and figures: the short ones are in every sentence. */
const stems = (text: string) => new Set(indexable(text).split(" ").filter((w) => w.length > 4 || /\d{2}/.test(w)).map((w) => w.slice(0, 6)));

/** The sentences of a message that talk about an item, or null when none does. */
function about(text: string, item: Set<string>): string | null {
  const sentences = text.split(/(?<=[.!?…])\s+|\n+/).filter((s) => s.trim());
  const kept = sentences.flatMap((s, i) => ([...stems(s)].some((w) => item.has(w)) ? [i] : []));
  if (!kept.length) return null;
  if (text.length <= WHOLE) return text;
  const joined = kept.map((i, n) => `${n && kept[n - 1] !== i - 1 ? "… " : ""}${sentences[i]!.trim()}`).join(" ");
  return joined.length > LONGEST ? `${joined.slice(0, LONGEST).trimEnd()}…` : joined;
}

/** One save handles many messages, and each stays linked to all it wrote: only what is about the item is worth reading. */
export function extracts<M extends { id: number; text: string }>(messages: M[], item: string): { said: M[]; other_messages?: number[] } {
  const wanted = stems(item);
  const found = messages.map((m) => ({ ...m, text: about(m.text, wanted) }));
  const said = found.filter((m) => m.text !== null) as M[];
  if (!said.length) return { said: messages.slice(0, 3).map((m) => ({ ...m, text: m.text.length > OPENING ? `${m.text.slice(0, OPENING).trimEnd()}…` : m.text })) };
  const others = found.filter((m) => m.text === null).map((m) => m.id);
  return { said, ...(others.length ? { other_messages: others } : {}) };
}
