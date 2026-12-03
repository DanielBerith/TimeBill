import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError, NotFoundError } from "../common/errors.js";
import { Formats } from "../common/formats.js";
import { Guard } from "../common/guard.js";
import { sumBy } from "../common/numbers.js";
import { StatusTransitions } from "../common/status-transitions.js";
import { daysOfWeek, weekStartOf } from "../common/weeks.js";
import type { Member } from "../members/member.js";
import type { Project } from "../projects/project.js";
import { TimeEntry } from "./time-entry.js";

export const TimesheetStatuses = ["Draft", "Submitted", "Approved", "Rejected"] as const;
export type TimesheetStatus = (typeof TimesheetStatuses)[number];

export interface TimesheetState {
  id: number;
  version: number;
  memberId: number;
  weekStart: DateOnly;
  status: TimesheetStatus;
  submittedAt: Date | null;
  submittedBy: string | null;
  decidedAt: Date | null;
  decidedBy: string | null;
  rejectionReason: string | null;
  createdAt: Date;
}

export interface EntryDetails {
  date: DateOnly;
  hours: number;
  billable: boolean;
  note: string | null;
}

export interface TimesheetSubmitted extends DomainEvent {
  readonly type: "TimesheetSubmitted";
  readonly timesheetId: number;
  readonly memberId: number;
  readonly weekStart: DateOnly;
  readonly hours: number;
}

export interface TimesheetApproved extends DomainEvent {
  readonly type: "TimesheetApproved";
  readonly timesheetId: number;
  readonly memberId: number;
  readonly weekStart: DateOnly;
  readonly hours: number;
  readonly billableHours: number;
  readonly approvedBy: string;
}

/** One member's week. Its entries can change while it is a draft or after it was rejected. */
export class Timesheet extends AggregateRoot {
  static readonly ReasonMaxLength = 500;
  static readonly Transitions = new StatusTransitions<TimesheetStatus>("Timesheet", TimesheetStatuses)
    .allow("Draft", "Submitted")
    .allow("Submitted", "Draft", "Approved", "Rejected")
    .allow("Rejected", "Submitted");

  readonly state: Readonly<TimesheetState>;
  readonly #state: TimesheetState;
  #entries: TimeEntry[];

  private constructor(state: TimesheetState, entries: readonly TimeEntry[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#entries = [...entries];
  }

  static start(memberId: number, date: DateOnly, now: Date): Timesheet {
    return new Timesheet(
      {
        id: 0,
        version: 0,
        memberId,
        weekStart: weekStartOf(date),
        status: "Draft",
        submittedAt: null,
        submittedBy: null,
        decidedAt: null,
        decidedBy: null,
        rejectionReason: null,
        createdAt: now,
      },
      [],
    );
  }

  static restore(state: TimesheetState, entries: readonly TimeEntry[]): Timesheet {
    return new Timesheet(state, entries);
  }

  get status(): TimesheetStatus {
    return this.#state.status;
  }

  get entries(): readonly TimeEntry[] {
    return this.#entries;
  }

  get allowedTransitions(): TimesheetStatus[] {
    return Timesheet.Transitions.allowedFrom(this.status);
  }

  get hours(): number {
    return sumBy(this.#entries, (e) => e.state.hours);
  }

  get billableHours(): number {
    return sumBy(this.#entries, (e) => (e.state.billable ? e.state.hours : 0));
  }

  get hoursByDay(): { date: DateOnly; hours: number }[] {
    return daysOfWeek(this.#state.weekStart).map((date) => ({ date, hours: this.#hoursOn(date) }));
  }

  get hoursByProject(): Map<number, number> {
    const groups = Map.groupBy(this.#entries, (e) => e.state.projectId);
    return new Map([...groups].map(([projectId, entries]) => [projectId, sumBy(entries, (e) => e.state.hours)]));
  }

  entry(entryId: number): TimeEntry {
    const entry = this.#entries.find((e) => e.id === entryId);
    if (!entry) {
      throw new NotFoundError("TimeEntry", entryId);
    }
    return entry;
  }

  log(details: EntryDetails, member: Member, project: Project, now: Date): TimeEntry {
    this.#ensureCanLog(details, member, project, now);
    const entry = TimeEntry.create({ ...details, projectId: project.id, roleId: member.state.roleId });
    this.#entries.push(entry);
    return entry;
  }

  /** The entry keeps the role it was logged under. */
  changeEntry(entryId: number, details: EntryDetails, member: Member, project: Project, now: Date): TimeEntry {
    const entry = this.entry(entryId);
    this.#ensureCanLog(details, member, project, now, entry);
    entry.change({ ...details, projectId: project.id, roleId: entry.state.roleId });
    return entry;
  }

  removeEntry(entryId: number): void {
    const entry = this.entry(entryId);
    this.#ensureEditable();
    this.#entries = this.#entries.filter((e) => e !== entry);
  }

  submit(actor: string, now: Date): void {
    Timesheet.Transitions.ensureCanTransition(this.status, "Submitted");
    if (this.#entries.length === 0) {
      throw new BusinessRuleError("timesheet_empty", `The week of ${this.#state.weekStart} has no time to submit.`);
    }
    const s = this.#state;
    s.status = "Submitted";
    s.submittedAt = now;
    s.submittedBy = actor;
    s.decidedAt = null;
    s.decidedBy = null;
    s.rejectionReason = null;
    this.raise((): TimesheetSubmitted => ({
      type: "TimesheetSubmitted",
      occurredAt: now,
      timesheetId: this.id,
      memberId: s.memberId,
      weekStart: s.weekStart,
      hours: this.hours,
    }));
  }

  withdraw(): void {
    Timesheet.Transitions.ensureCanTransition(this.status, "Draft");
    this.#state.status = "Draft";
    this.#state.submittedAt = null;
    this.#state.submittedBy = null;
  }

  approve(actor: string, now: Date): void {
    this.#decide("Approved", null, actor, now);
    const { memberId, weekStart } = this.#state;
    this.raise((): TimesheetApproved => ({
      type: "TimesheetApproved",
      occurredAt: now,
      timesheetId: this.id,
      memberId,
      weekStart,
      hours: this.hours,
      billableHours: this.billableHours,
      approvedBy: actor,
    }));
  }

  reject(reason: string, actor: string, now: Date): void {
    this.#decide("Rejected", Guard.text(reason, "Reason", Timesheet.ReasonMaxLength), actor, now);
  }

  #decide(to: TimesheetStatus, reason: string | null, actor: string, now: Date): void {
    Timesheet.Transitions.ensureCanTransition(this.status, to);
    this.#state.status = to;
    this.#state.decidedAt = now;
    this.#state.decidedBy = actor;
    this.#state.rejectionReason = reason;
  }

  #ensureEditable(): void {
    if (this.status === "Approved") {
      throw new BusinessRuleError("timesheet_approved", `The week of ${this.#state.weekStart} is approved; its entries are locked.`);
    }
    if (this.status === "Submitted") {
      throw new BusinessRuleError("timesheet_submitted", `The week of ${this.#state.weekStart} is waiting for approval; withdraw it to make changes.`);
    }
  }

  #ensureCanLog(details: EntryDetails, member: Member, project: Project, now: Date, replaced?: TimeEntry): void {
    this.#ensureEditable();
    member.ensureActive();
    project.ensureOpen();
    const { date, hours } = details;
    if (weekStartOf(date) !== this.#state.weekStart) {
      throw new BusinessRuleError("other_week", `${date} is not in the week of ${this.#state.weekStart}; log it as a new entry.`);
    }
    if (date > dateOf(now)) {
      throw new BusinessRuleError("date_in_future", `Time cannot be logged for ${date}, which is still to come.`);
    }
    const total = this.#hoursOn(date) - (replaced?.state.date === date ? replaced.state.hours : 0) + hours;
    if (total > member.dailyLimit) {
      throw new BusinessRuleError(
        "daily_limit_exceeded",
        `${member.code} would have ${Formats.number(total)} hours on ${date}; the daily limit is ${Formats.number(member.dailyLimit)}.`,
      );
    }
  }

  #hoursOn(date: DateOnly): number {
    return sumBy(this.#entries, (e) => (e.state.date === date ? e.state.hours : 0));
  }
}
