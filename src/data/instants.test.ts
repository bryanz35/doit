import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonths, startOfWeek } from "./instants.ts";

test("addMonths clamps to the end of a shorter month", () => {
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonths("2028-01-31", 1), "2028-02-29"); // leap year
  assert.equal(addMonths("2026-12-15", 1), "2027-01-15"); // across a year
  assert.equal(addMonths("2026-03-31", -1), "2026-02-28");
});

test("startOfWeek is the Monday on or before", () => {
  assert.equal(startOfWeek("2026-11-30"), "2026-11-30"); // a Monday
  assert.equal(startOfWeek("2026-12-06"), "2026-11-30"); // its Sunday
  assert.equal(startOfWeek("2027-01-01"), "2026-12-28"); // across a year
});
