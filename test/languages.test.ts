import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DEFAULT_LANGUAGE, LANGUAGES, isLanguage } from "../src/languages/index.ts";

const shape = (value: object): string[] =>
  Object.entries(value).flatMap(([key, v]) => (typeof v === "object" ? shape(v).map((k) => `${key}.${k}`) : [`${key}: ${typeof v}`]));

test("every language says everything the page needs", () => {
  assert.equal(DEFAULT_LANGUAGE, "fr");
  assert.equal(isLanguage("toString"), false);
  for (const [name, texts] of Object.entries(LANGUAGES)) {
    assert.deepEqual(shape(texts).sort(), shape(LANGUAGES.en).sort(), name);
    assert.doesNotThrow(() => new Intl.DateTimeFormat(texts.locale));
  }
});

/** The same in every language. */
const NAMES = /Garmin Connect|>Coach<|>kg</g;

test("the words of the page are only in the dictionaries", () => {
  const web = join(import.meta.dirname, "../src/web");
  for (const file of readdirSync(web, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"))) {
    const code = readFileSync(join(web, file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "").replace(NAMES, "");
    assert.deepEqual(code.match(/>[A-Za-z][^<>{}()=;\n]*<|(?:aria-label|placeholder|alt|question|label)="[^"]+"/g) ?? [], [], file);
  }
});
