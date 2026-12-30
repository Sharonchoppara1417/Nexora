import assert from "node:assert/strict";
import test from "node:test";
import {
  computeOccurrenceDate,
  computeRemindAtIso,
  generateOccurrenceDates,
  isValidTimeZone,
  todayInTimeZone,
} from "./recurrence.js";

test("computeOccurrenceDate handles daily, weekly, and monthly intervals including month-end anchor preservation", () => {
  assert.equal(computeOccurrenceDate("2026-12-01", "daily", 2, 0), "2026-12-01");
  assert.equal(computeOccurrenceDate("2026-12-01", "daily", 2, 3), "2026-12-07");
  assert.equal(computeOccurrenceDate("2026-12-01", "weekly", 1, 2), "2026-12-15");

  // Month-end anchor preservation: Jan 31 -> Feb 28 -> Mar 31 -> Apr 30
  assert.equal(computeOccurrenceDate("2026-01-31", "monthly", 1, 1), "2026-02-28");
  assert.equal(computeOccurrenceDate("2026-01-31", "monthly", 1, 2), "2026-03-31");
  assert.equal(computeOccurrenceDate("2026-01-31", "monthly", 1, 3), "2026-04-30");

  // Leap year Feb 29
  assert.equal(computeOccurrenceDate("2024-01-31", "monthly", 1, 1), "2024-02-29");
});

test("generateOccurrenceDates respects endDate and horizonDate without exceeding limits", () => {
  const dates = generateOccurrenceDates({
    frequency: "weekly",
    intervalCount: 1,
    startDate: "2026-12-01",
    endDate: "2026-12-16",
    horizonDate: "2026-12-31",
  });
  assert.deepEqual(dates, ["2026-12-01", "2026-12-08", "2026-12-15"]);
});

test("computeRemindAtIso respects user timezone and reminder offset", () => {
  // 2026-12-30 09:00 UTC with 60 min offset -> 2026-12-30T08:00:00.000Z
  assert.equal(
    computeRemindAtIso("2026-12-30", 60, "UTC"),
    "2026-12-30T08:00:00.000Z",
  );

  // 2026-12-30 09:00 Asia/Kolkata (UTC+05:30) -> 03:30 UTC
  assert.equal(
    computeRemindAtIso("2026-12-30", 0, "Asia/Kolkata"),
    "2026-12-30T03:30:00.000Z",
  );

  // 2026-12-30 09:00 America/New_York (EST, UTC-05:00) -> 14:00 UTC
  assert.equal(
    computeRemindAtIso("2026-12-30", 0, "America/New_York"),
    "2026-12-30T14:00:00.000Z",
  );
});

test("isValidTimeZone and todayInTimeZone validate IANA timezones", () => {
  assert.equal(isValidTimeZone("UTC"), true);
  assert.equal(isValidTimeZone("Asia/Kolkata"), true);
  assert.equal(isValidTimeZone("Invalid/Zone"), false);
  assert.match(todayInTimeZone("UTC", new Date("2026-12-30T12:00:00Z")), /^2026-12-30$/);
});
