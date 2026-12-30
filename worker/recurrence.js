export const RECURRENCE_FREQUENCIES = new Set(["daily", "weekly", "monthly"]);
export const RECURRENCE_STATUSES = new Set(["active", "paused", "stopped"]);
export const REMINDER_STATUSES = new Set(["pending", "dismissed", "handled"]);
export const MAX_RECURRENCE_HORIZON_DAYS = 90;
export const MAX_GENERATED_OCCURRENCES = 60;

export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== "string" || !timeZone.trim()) return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: timeZone.trim() });
    return true;
  } catch {
    return false;
  }
}

export function todayInTimeZone(timeZone = "UTC", now = new Date()) {
  const safeTz = isValidTimeZone(timeZone) ? timeZone.trim() : "UTC";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function addUtcDays(isoDate, deltaDays) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return date.toISOString().slice(0, 10);
}

/**
 * Computes the Nth occurrence date from startDate, preserving the original
 * anchor day-of-month for monthly recurrence (e.g. Jan 31 -> Feb 28 -> Mar 31).
 */
export function computeOccurrenceDate(startDate, frequency, intervalCount, stepIndex) {
  if (stepIndex === 0) return startDate;

  if (frequency === "daily") {
    return addUtcDays(startDate, stepIndex * intervalCount);
  }

  if (frequency === "weekly") {
    return addUtcDays(startDate, stepIndex * intervalCount * 7);
  }

  if (frequency === "monthly") {
    const [startYear, startMonth, anchorDay] = startDate.split("-").map(Number);
    const totalMonths = startMonth - 1 + stepIndex * intervalCount;
    const targetYear = startYear + Math.floor(totalMonths / 12);
    const targetMonthZeroBased = ((totalMonths % 12) + 12) % 12;
    const daysInTargetMonth = new Date(
      Date.UTC(targetYear, targetMonthZeroBased + 1, 0),
    ).getUTCDate();
    const clampedDay = Math.min(anchorDay, daysInTargetMonth);
    return new Date(
      Date.UTC(targetYear, targetMonthZeroBased, clampedDay),
    ).toISOString().slice(0, 10);
  }

  throw new Error(`Unsupported recurrence frequency: ${frequency}`);
}

export function generateOccurrenceDates({
  frequency,
  intervalCount = 1,
  startDate,
  endDate = null,
  horizonDate,
  maxOccurrences = MAX_GENERATED_OCCURRENCES,
}) {
  const limitDate = endDate && endDate < horizonDate ? endDate : horizonDate;
  const dates = [];

  for (let step = 0; step < maxOccurrences; step += 1) {
    const nextDate = computeOccurrenceDate(startDate, frequency, intervalCount, step);
    if (nextDate > limitDate) break;
    dates.push(nextDate);
  }

  return dates;
}

function getTimeZoneOffsetMs(timeZone, utcDate) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(utcDate);

  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const hour = Number(map.hour === "24" ? "00" : map.hour);
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    hour,
    Number(map.minute),
    Number(map.second),
  );
  return asUtc - utcDate.getTime();
}

/**
 * Converts a YYYY-MM-DD due date at 09:00 in the user's timezone to a UTC ISO string,
 * subtracting offsetMinutes for reminder timing.
 */
export function computeRemindAtIso(dueDate, offsetMinutes = 0, timeZone = "UTC") {
  const safeTz = isValidTimeZone(timeZone) ? timeZone.trim() : "UTC";
  const [year, month, day] = dueDate.split("-").map(Number);
  const targetLocalUtc = Date.UTC(year, month - 1, day, 9, 0, 0);

  // Two-pass offset resolution handles DST transitions accurately.
  const firstGuess = new Date(targetLocalUtc);
  const offset1 = getTimeZoneOffsetMs(safeTz, firstGuess);
  const secondGuess = new Date(targetLocalUtc - offset1);
  const offset2 = getTimeZoneOffsetMs(safeTz, secondGuess);
  const dueUtcMs = targetLocalUtc - offset2;

  return new Date(dueUtcMs - offsetMinutes * 60 * 1000).toISOString();
}
