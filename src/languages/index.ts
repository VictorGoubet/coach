import { type Texts, en } from "./en.ts";
import { fr } from "./fr.ts";

/** To add a language: one file with the same keys as `en.ts`, and its name here. */
export const LANGUAGES = { fr, en } satisfies Record<string, Texts>;
export type Language = keyof typeof LANGUAGES;
export type WatchKey = keyof Texts["watch"]["measures"];
export type ErrorCode = keyof Texts["errors"];
export type { Texts };

export const DEFAULT_LANGUAGE: Language = "fr";
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as [Language, ...Language[]];
export const isLanguage = (value: unknown): value is Language => typeof value === "string" && Object.hasOwn(LANGUAGES, value);
