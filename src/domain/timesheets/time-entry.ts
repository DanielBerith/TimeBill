import type { DateOnly } from "../common/dates.js";
import { Entity } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { round } from "../common/numbers.js";

export interface EntryState {
  date: DateOnly;
  projectId: number;
  /** The member's role when the time was logged, which decides the rate. */
  roleId: number;
  hours: number;
  billable: boolean;
  note: string | null;
}

export class TimeEntry extends Entity {
  static readonly NoteMaxLength = 500;
  static readonly StepsPerHour = 4;

  #state: EntryState;

  constructor(id: number, state: EntryState) {
    super(id);
    this.#state = { ...state };
  }

  static create(state: EntryState): TimeEntry {
    const entry = new TimeEntry(0, state);
    entry.change(state);
    return entry;
  }

  get state(): Readonly<EntryState> {
    return this.#state;
  }

  change(state: EntryState): void {
    const { hours } = state;
    if (!(hours > 0 && hours <= 24) || round(hours * TimeEntry.StepsPerHour, 6) % 1 !== 0) {
      throw new BusinessRuleError("invalid_hours", "Hours must be quarter hours from 0.25 to 24.");
    }
    this.#state = { ...state, note: Guard.optionalText(state.note, "Note", TimeEntry.NoteMaxLength) };
  }
}
