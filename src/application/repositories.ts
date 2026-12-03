import type { Client } from "../domain/clients/client.js";
import type { DateOnly } from "../domain/common/dates.js";
import { NotFoundError } from "../domain/common/errors.js";
import type { BillableEntry } from "../domain/invoices/billing.js";
import type { Invoice, InvoiceStatus } from "../domain/invoices/invoice.js";
import type { Member } from "../domain/members/member.js";
import type { ProjectHours } from "../domain/projects/budget.js";
import type { Project, ProjectStatus } from "../domain/projects/project.js";
import type { Role } from "../domain/roles/role.js";
import type { EntryState } from "../domain/timesheets/time-entry.js";
import type { Timesheet, TimesheetStatus } from "../domain/timesheets/timesheet.js";
import type { AuditRepositories } from "./audit/audit-service.js";
import type { PageRequest, Paged } from "./common/paging.js";
import type { UnitOfWork } from "./common/ports.js";

export interface SearchFilter extends PageRequest {
  search?: string | undefined;
}

export interface ActiveFilter extends SearchFilter {
  isActive?: boolean | undefined;
}

interface CodedRepository<A> {
  get(id: number): A | undefined;
  byIds(ids: readonly number[]): Map<number, A>;
  codeTaken(code: string): boolean;
  add(aggregate: A): A;
}

export interface ClientRepository extends CodedRepository<Client> {
  list(filter: ActiveFilter): Paged<Client>;
}

export interface RoleRepository extends CodedRepository<Role> {
  list(filter: SearchFilter): Paged<Role>;
}

export interface MemberFilter extends ActiveFilter {
  roleId?: number | undefined;
}

export interface MemberRepository extends CodedRepository<Member> {
  list(filter: MemberFilter): Paged<Member>;
  /** Active members without a submitted or approved timesheet for the week. */
  withoutTimesheet(weekStart: DateOnly): Member[];
}

export interface ProjectFilter extends SearchFilter {
  clientId?: number | undefined;
  status?: ProjectStatus | undefined;
}

export interface ProjectRepository extends CodedRepository<Project> {
  list(filter: ProjectFilter): Paged<Project>;
  hours(projectIds: readonly number[]): Map<number, ProjectHours>;
}

export interface TimesheetFilter extends PageRequest {
  memberId?: number | undefined;
  status?: TimesheetStatus | undefined;
  weekFrom?: DateOnly | undefined;
  weekTo?: DateOnly | undefined;
}

export interface EntryFilter extends PageRequest {
  memberId?: number | undefined;
  projectId?: number | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
  billable?: boolean | undefined;
  invoiced?: boolean | undefined;
  status?: TimesheetStatus | undefined;
}

export interface EntryRecord extends EntryState {
  id: number;
  timesheetId: number;
  memberId: number;
  memberCode: string;
  projectCode: string;
  status: TimesheetStatus;
  invoiceId: number | null;
}

export interface BillableFilter {
  projectId?: number | undefined;
  from?: DateOnly | undefined;
  to: DateOnly;
}

export interface TimesheetRepository {
  get(id: number): Timesheet | undefined;
  forWeek(memberId: number, weekStart: DateOnly): Timesheet | undefined;
  ofEntry(entryId: number): Timesheet | undefined;
  list(filter: TimesheetFilter): Paged<Timesheet>;
  entry(entryId: number): EntryRecord | undefined;
  entries(filter: EntryFilter): Paged<EntryRecord>;
  billable(filter: BillableFilter): BillableEntry[];
  add(timesheet: Timesheet): Timesheet;
}

export interface InvoiceFilter extends PageRequest {
  projectId?: number | undefined;
  clientId?: number | undefined;
  status?: InvoiceStatus | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
}

export interface InvoiceRepository {
  get(id: number): Invoice | undefined;
  list(filter: InvoiceFilter): Paged<Invoice>;
  issuedCount(): number;
  add(invoice: Invoice): Invoice;
}

export interface Repositories extends AuditRepositories {
  clients: ClientRepository;
  roles: RoleRepository;
  members: MemberRepository;
  projects: ProjectRepository;
  timesheets: TimesheetRepository;
  invoices: InvoiceRepository;
}

export type AppUnitOfWork = UnitOfWork<Repositories>;

export function found<T>(value: T | undefined, entityName: string, key: number | string): T {
  if (value === undefined) {
    throw new NotFoundError(entityName, key);
  }
  return value;
}
