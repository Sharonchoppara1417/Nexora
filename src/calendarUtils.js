export const REMINDER_OFFSET_OPTIONS = [
  { value: "", label: "No reminder" },
  { value: "0", label: "On due date (9:00 AM)" },
  { value: "60", label: "1 hour before" },
  { value: "1440", label: "1 day before" },
  { value: "2880", label: "2 days before" },
  { value: "10080", label: "1 week before" },
];

export function toIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export function addDays(isoDate, delta) {
  const base = parseIsoDate(isoDate) || new Date();
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta);
  return toIsoDate(next);
}

export function addMonths(isoDate, delta) {
  const base = parseIsoDate(isoDate) || new Date();
  const targetMonth = base.getMonth() + delta;
  const firstOfTarget = new Date(base.getFullYear(), targetMonth, 1);
  const daysInTarget = new Date(
    firstOfTarget.getFullYear(),
    firstOfTarget.getMonth() + 1,
    0,
  ).getDate();
  const clampedDay = Math.min(base.getDate(), daysInTarget);
  return toIsoDate(new Date(firstOfTarget.getFullYear(), firstOfTarget.getMonth(), clampedDay));
}

export function getMonthGridDays(anchorIso) {
  const anchor = parseIsoDate(anchorIso) || new Date();
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const startOffset = firstOfMonth.getDay(); // 0 (Sun) .. 6 (Sat)
  const gridStart = new Date(year, month, 1 - startOffset);

  const days = [];
  for (let i = 0; i < 42; i += 1) {
    const current = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + i,
    );
    days.push({
      iso: toIsoDate(current),
      dayNumber: current.getDate(),
      inCurrentMonth: current.getMonth() === month,
    });
  }
  return days;
}

export function getWeekDays(anchorIso) {
  const anchor = parseIsoDate(anchorIso) || new Date();
  const startOffset = anchor.getDay();
  const weekStart = new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate() - startOffset,
  );

  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const current = new Date(
      weekStart.getFullYear(),
      weekStart.getMonth(),
      weekStart.getDate() + i,
    );
    days.push({
      iso: toIsoDate(current),
      dayNumber: current.getDate(),
      inCurrentMonth: current.getMonth() === anchor.getMonth(),
    });
  }
  return days;
}

export function getTaskDeadlineStatus(task, todayIso) {
  if (task?.completed) return "completed";
  if (!task?.dueDate) return "unscheduled";
  if (task.dueDate < todayIso) return "overdue";
  if (task.dueDate === todayIso) return "today";
  return "upcoming";
}

export function formatCalendarHeading(view, anchorIso) {
  const date = parseIsoDate(anchorIso) || new Date();
  if (view === "month") {
    return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }
  if (view === "week") {
    const week = getWeekDays(anchorIso);
    const start = parseIsoDate(week[0].iso);
    const end = parseIsoDate(week[6].iso);
    const startStr = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const endStr = end.toLocaleDateString("en-US", {
      month: start.getMonth() === end.getMonth() ? undefined : "short",
      day: "numeric",
      year: "numeric",
    });
    return `${startStr} – ${endStr}`;
  }
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function formatShortDate(isoDate) {
  const date = parseIsoDate(isoDate);
  if (!date) return "No due date";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
