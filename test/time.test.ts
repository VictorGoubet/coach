import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, diffDays, isDay, localDay, localTime, longDay, weekStart } from "../src/server/time.ts";

const PARIS = "Europe/Paris";

test("the local day changes at local midnight, not at UTC midnight", () => {
  assert.equal(localDay(new Date("2026-12-24T22:59:00Z"), PARIS), "2026-12-24");
  assert.equal(localDay(new Date("2026-12-24T23:30:00Z"), PARIS), "2026-12-25");
  assert.equal(localTime(new Date("2026-12-24T23:05:00Z"), PARIS), "00:05");
});

test("days stay whole across daylight saving changes", () => {
  assert.equal(addDays("2026-03-28", 1), "2026-03-29");
  assert.equal(addDays("2026-03-29", 1), "2026-03-30");
  assert.equal(diffDays("2026-10-24", "2026-10-26"), 2);
  assert.equal(localDay(new Date("2026-10-25T22:30:00Z"), PARIS), "2026-10-25");
});

test("weeks start on Monday", () => {
  assert.equal(weekStart("2026-12-24"), "2026-12-21");
  assert.equal(weekStart("2026-12-27"), "2026-12-21");
  assert.equal(weekStart("2026-12-21"), "2026-12-21");
});

test("impossible dates are refused", () => {
  assert.equal(isDay("2028-02-29"), true);
  assert.equal(isDay("2026-02-29"), false);
  assert.equal(isDay("2026-13-01"), false);
  assert.equal(isDay("tomorrow"), false);
});

test("days read in words", () => {
  assert.match(longDay("2026-12-24"), /^Thursday,? 24 December 2026$/);
});
