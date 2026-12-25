import { DEFAULT_LANGUAGE, LANGUAGES, type Language, type Texts, isLanguage } from "../../languages/index.ts";

/** Kept in the browser too, for the sign-in screen: it shows before the person is known. */
const KEY = "language";
const remembered = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // Some browsers forbid storage.
  }
};

export let language: Language;
/** The words of the page. Read it while drawing, never when a file loads: it changes with the language. */
export let t: Texts;

function use(next: Language) {
  language = next;
  t = LANGUAGES[next];
  document.documentElement.lang = next;
}
use([remembered(), navigator.language.slice(0, 2)].find(isLanguage) ?? DEFAULT_LANGUAGE);

export function setLanguage(next: Language) {
  if (next === language) return;
  use(next);
  try {
    localStorage.setItem(KEY, next);
  } catch {}
  dispatchEvent(new Event("language"));
}
