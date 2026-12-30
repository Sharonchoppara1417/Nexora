import assert from "node:assert/strict";
import test from "node:test";
import {
  addDays,
  addMonths,
  formatCalendarHeading,
  getMonthGridDays,
  getTaskDeadlineStatus,
  getWeekDays,
} from "./calendarUtils.js";

test("getMonthGridDays returns 42 days covering the full month grid", () => {
  const days = getMonthGridDays("2026-12-30");
  assert.equal(days.length, 42);
  const inMonth = days.filter((day) => day.inCurrentMonth);
  assert.equal(inMonth.length, 31);
  assert.equal(inMonth[0].iso, "2026-12-01");
  assert.equal(inMonth[inMonth.length - 1].iso, "2026-12-31");
});

test("getWeekDays returns 7 consecutive days from Sunday to Saturday", () => {
  // 2026-12-30 is a Wednesday
  const week = getWeekDays("2026-12-30");
  assert.equal(week.length, 7);
  assert.equal(week[0].iso, "2026-12-27");
  assert.equal(week[6].iso, "2027-01-02");
});

test("addDays and addMonths handle month boundaries and month-end clamping", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2026-12-15", 1), "2027-01-15");
});

test("getTaskDeadlineStatus distinguishes overdue, today, upcoming, completed, and unscheduled tasks", () => {
  const today = "2026-12-30";
  assert.equal(
    getTaskDeadlineStatus({ completed: true, dueDate: "2026-12-20" }, today),
    "completed",
  );
  assert.equal(
    getTaskDeadlineStatus({ completed: false, dueDate: "2026-12-29" }, today),
    "overdue",
  );
  assert.equal(
    getTaskDeadlineStatus({ completed: false, dueDate: "2026-12-30" }, today),
    "today",
  );
  assert.equal(
    getTaskDeadlineStatus({ completed: false, dueDate: "2027-01-05" }, today),
    "upcoming",
  );
  assert.equal(
    getTaskDeadlineStatus({ completed: false, dueDate: null }, today),
    "unscheduled",
  );
});

test("formatCalendarHeading formats Month, Week, and Day headings", () => {
  assert.match(formatCalendarHeading("month", "2026-12-30"), /December 2026/);
  assert.match(formatCalendarHeading("week", "2026-12-30"), /Dec 27/);
  assert.match(formatCalendarHeading("day", "2026-12-30"), /December 30, 2026/);
});
