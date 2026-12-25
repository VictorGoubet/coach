import { indexable } from "../data/vocabulary.ts";

const WHOLE = 300;
const LONGEST = 500;
const OPENING = 200;

/** Long words only: the short ones are in every sentence. */
const stems = (text: string) => new Set(indexable(text).split(" ").filter((w) => w.length > 4 && !/\d/.test(w)).map((w) => w.slice(0, 6)));
/** One common word proves nothing. The name of the item does. */
const ENOUGH = 2;

/** The sentences of a message that talk about an item, or null when none does. */
function about(text: string, name: Set<string>, words: Set<string>): string | null {
  const sentences = text.split(/(?<=[.!?…])\s+|\n+/).filter((s) => s.trim());
  const kept = sentences.flatMap((s, i) => ([...stems(s)].some((w) => name.has(w)) || [...stems(s)].filter((w) => words.has(w)).length >= ENOUGH ? [i] : []));
  if (!kept.length) return null;
  if (text.length <= WHOLE) return text;
  const joined = kept.map((i, n) => `${n && kept[n - 1] !== i - 1 ? "… " : ""}${sentences[i]!.trim()}`).join(" ");
  return joined.length > LONGEST ? `${joined.slice(0, LONGEST).trimEnd()}…` : joined;
}

/** One save handles many messages, and each stays linked to all it wrote: only what is about the item is worth reading. */
export function extracts<M extends { id: number; text: string }>(messages: M[], name: string, words: string): { said: M[]; other_messages?: number[] } {
  const [named, around] = [stems(name), stems(words)];
  const found = messages.map((m) => ({ ...m, text: about(m.text, named, around) }));
  const said = found.filter((m) => m.text !== null) as M[];
  if (!said.length && messages.length === 1) return { said: messages.map((m) => ({ ...m, text: m.text.length > OPENING ? `${m.text.slice(0, OPENING).trimEnd()}…` : m.text })) };
  const others = found.filter((m) => m.text === null).map((m) => m.id);
  return { said, ...(others.length ? { other_messages: others } : {}) };
}
