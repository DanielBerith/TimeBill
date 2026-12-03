import { z } from "zod";
import { dateOf, type DateOnly } from "../../domain/common/dates.js";
import { weekStartOf } from "../../domain/common/weeks.js";
import type { Member } from "../../domain/members/member.js";
import { TimeEntry } from "../../domain/timesheets/time-entry.js";
import { Timesheet, TimesheetStatuses, type TimesheetState, type TimesheetStatus } from "../../domain/timesheets/timesheet.js";
import { mapPage, type Paged } from "../common/paging.js";
import type { Transaction } from "../common/ports.js";
import { boolean, checkDateRange, date, id, number, object, optionalText, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type EntryRecord, type Repositories } from "../repositories.js";

const entryShape = {
  projectId: id(),
  date: date(),
  hours: number({ min: 0, max: 24, decimals: 2 }),
  billable: boolean().default(true),
  note: optionalText(TimeEntry.NoteMaxLength),
};

const logRequest = object({ memberId: id(), ...entryShape });

const changeRequest = object(entryShape);

const rejectRequest = object({ reason: text(Timesheet.ReasonMaxLength) });

const entryQuery = z
  .object({
    memberId: query.id(),
    projectId: query.id(),
    from: query.date(),
    to: query.date(),
    billable: query.boolean(),
    invoiced: query.boolean(),
    status: query.oneOf(TimesheetStatuses),
    ...pagingShape,
  })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

const timesheetQuery = z
  .object({ memberId: query.id(), status: query.oneOf(TimesheetStatuses), weekFrom: query.date(), weekTo: query.date(), ...pagingShape })
  .superRefine((value, ctx) => checkDateRange(value.weekFrom, value.weekTo, ctx, "weekTo", "weekFrom"));

const missingQuery = z.object({ week: query.date() });

export interface TimesheetDto extends Omit<TimesheetState, "version"> {
  memberCode: string;
  hours: number;
  billableHours: number;
  allowedTransitions: TimesheetStatus[];
}

export interface TimesheetDetailsDto extends TimesheetDto {
  days: { date: DateOnly; hours: number }[];
  entries: EntryRecord[];
}

export interface MissingTimesheetsDto {
  weekStart: DateOnly;
  members: { id: number; code: string; name: string }[];
}

export class TimesheetService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  entries(input: unknown): Paged<EntryRecord> {
    const filter = parse(entryQuery, input);
    return this.#uow.read((tx) => tx.timesheets.entries(filter));
  }

  entry(id: number): EntryRecord {
    return this.#uow.read((tx) => found(tx.timesheets.entry(id), "TimeEntry", id));
  }

  /** Logs time on the member's timesheet for that week, starting one if needed. */
  log(actor: string, input: unknown): Promise<EntryRecord> {
    const request = parse(logRequest, input);
    return this.#uow.write(actor, (tx) => {
      const member = found(tx.members.get(request.memberId), "Member", request.memberId);
      const project = found(tx.projects.get(request.projectId), "Project", request.projectId);
      const timesheet =
        tx.timesheets.forWeek(member.id, weekStartOf(request.date)) ?? tx.timesheets.add(Timesheet.start(member.id, request.date, tx.now));
      const entry = timesheet.log(request, member, project, tx.now);
      tx.save();
      return found(tx.timesheets.entry(entry.id), "TimeEntry", entry.id);
    });
  }

  changeEntry(actor: string, id: number, input: unknown): Promise<EntryRecord> {
    const request = parse(changeRequest, input);
    return this.#uow.write(actor, (tx) => {
      const timesheet = found(tx.timesheets.ofEntry(id), "TimeEntry", id);
      const member = found(tx.members.get(timesheet.state.memberId), "Member", timesheet.state.memberId);
      const project = found(tx.projects.get(request.projectId), "Project", request.projectId);
      timesheet.changeEntry(id, request, member, project, tx.now);
      tx.save();
      return found(tx.timesheets.entry(id), "TimeEntry", id);
    });
  }

  removeEntry(actor: string, id: number): Promise<void> {
    return this.#uow.write(actor, (tx) => found(tx.timesheets.ofEntry(id), "TimeEntry", id).removeEntry(id));
  }

  list(input: unknown): Paged<TimesheetDto> {
    const filter = parse(timesheetQuery, input);
    return this.#uow.read((tx) => {
      const page = tx.timesheets.list(filter);
      const members = tx.members.byIds(page.items.map((s) => s.state.memberId));
      return mapPage(page, (s) => timesheetDto(s, members.get(s.state.memberId)));
    });
  }

  get(id: number): TimesheetDetailsDto {
    return this.#uow.read((tx) => describe(tx, found(tx.timesheets.get(id), "Timesheet", id)));
  }

  /** Who still has to submit a week, by default the current one. */
  missing(input: unknown): MissingTimesheetsDto {
    const { week } = parse(missingQuery, input);
    return this.#uow.read((tx) => {
      const weekStart = weekStartOf(week ?? dateOf(tx.now));
      const members = tx.members.withoutTimesheet(weekStart).map(({ id, code, state }) => ({ id, code, name: state.name }));
      return { weekStart, members };
    });
  }

  submit(actor: string, id: number): Promise<TimesheetDetailsDto> {
    return this.#change(actor, id, (timesheet, tx) => timesheet.submit(tx.actor, tx.now));
  }

  withdraw(actor: string, id: number): Promise<TimesheetDetailsDto> {
    return this.#change(actor, id, (timesheet) => timesheet.withdraw());
  }

  /** The hours count against each project's budget from here on. */
  approve(actor: string, id: number): Promise<TimesheetDetailsDto> {
    return this.#change(actor, id, (timesheet, tx) => {
      const added = timesheet.hoursByProject;
      const used = tx.projects.hours([...added.keys()]);
      timesheet.approve(tx.actor, tx.now);
      for (const [projectId, hours] of added) {
        const before = used.get(projectId)?.approved ?? 0;
        found(tx.projects.get(projectId), "Project", projectId).recordUsage(before, before + hours, tx.now);
      }
    });
  }

  reject(actor: string, id: number, input: unknown): Promise<TimesheetDetailsDto> {
    const { reason } = parse(rejectRequest, input);
    return this.#change(actor, id, (timesheet, tx) => timesheet.reject(reason, tx.actor, tx.now));
  }

  #change(actor: string, id: number, change: (timesheet: Timesheet, tx: Transaction<Repositories>) => void): Promise<TimesheetDetailsDto> {
    return this.#uow.write(actor, (tx) => {
      const timesheet = found(tx.timesheets.get(id), "Timesheet", id);
      change(timesheet, tx);
      tx.save();
      return describe(tx, timesheet);
    });
  }
}

function describe(tx: Transaction<Repositories>, timesheet: Timesheet): TimesheetDetailsDto {
  const { memberId, weekStart } = timesheet.state;
  const days = timesheet.hoursByDay;
  const records = timesheet.entries.map((entry) => found(tx.timesheets.entry(entry.id), "TimeEntry", entry.id));
  return {
    ...timesheetDto(timesheet, tx.members.get(memberId)),
    weekStart,
    days,
    entries: records.sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1)),
  };
}

function timesheetDto(timesheet: Timesheet, member: Member | undefined): TimesheetDto {
  const { version: _version, ...state } = timesheet.state;
  return {
    ...state,
    id: timesheet.id,
    memberCode: member?.code ?? "",
    hours: timesheet.hours,
    billableHours: timesheet.billableHours,
    allowedTransitions: timesheet.allowedTransitions,
  };
}
