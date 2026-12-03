import { addDays, dayOfWeek, eachDay, type DateOnly } from "./dates.js";

/** Weeks run from Monday to Sunday and are named by their Monday. */
export function weekStartOf(date: DateOnly): DateOnly {
  return addDays(date, -((dayOfWeek(date) + 6) % 7));
}

export function daysOfWeek(weekStart: DateOnly): DateOnly[] {
  return eachDay(weekStart, addDays(weekStart, 6));
}
