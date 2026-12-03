import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, notExists, or, sql, type SQL } from "drizzle-orm";
import { paged, pageWindow, type Paged } from "../../application/common/paging.js";
import type {
  ActiveFilter,
  BillableFilter,
  ClientRepository,
  EntryFilter,
  EntryRecord,
  InvoiceFilter,
  InvoiceRepository,
  MemberFilter,
  MemberRepository,
  ProjectFilter,
  ProjectRepository,
  Repositories,
  RoleRepository,
  SearchFilter,
  TimesheetFilter,
  TimesheetRepository,
} from "../../application/repositories.js";
import type { Client } from "../../domain/clients/client.js";
import type { DateOnly } from "../../domain/common/dates.js";
import type { AggregateRoot } from "../../domain/common/entity.js";
import { round } from "../../domain/common/numbers.js";
import type { BillableEntry } from "../../domain/invoices/billing.js";
import type { Invoice } from "../../domain/invoices/invoice.js";
import type { Member } from "../../domain/members/member.js";
import type { ProjectHours } from "../../domain/projects/budget.js";
import type { Project } from "../../domain/projects/project.js";
import type { Role } from "../../domain/roles/role.js";
import type { Timesheet, TimesheetStatus } from "../../domain/timesheets/timesheet.js";
import { SqliteAuditRepository } from "./audit-repository.js";
import {
  clientMapping,
  invoiceMapping,
  memberMapping,
  projectMapping,
  restoreClient,
  restoreInvoice,
  restoreMember,
  restoreProject,
  restoreRole,
  restoreTimesheet,
  roleMapping,
  timesheetMapping,
} from "./mappings.js";
import { allOf, contains, countRows, groupBy, Repository } from "./repository.js";
import { billedEntries, clients, invoiceLines, invoices, members, projects, rates, roles, timeEntries, timesheets } from "./schema.js";
import type { RepositoryContext } from "./unit-of-work.js";

function byId<A extends AggregateRoot>(aggregates: readonly A[]): Map<number, A> {
  return new Map(aggregates.map((a) => [a.id, a]));
}

export class SqliteClientRepository extends Repository<Client> implements ClientRepository {
  protected readonly mapping = clientMapping;

  get(id: number): Client | undefined {
    return this.byIds([id]).get(id);
  }

  byIds(ids: readonly number[]): Map<number, Client> {
    return byId(this.#restore(this.db.select().from(clients).where(inArray(clients.id, [...new Set(ids)])).all()));
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, clients, eq(clients.code, code)) > 0;
  }

  list(filter: ActiveFilter): Paged<Client> {
    const condition = allOf([
      filter.search ? or(contains(clients.code, filter.search), contains(clients.name, filter.search)) : undefined,
      filter.isActive === undefined ? undefined : eq(clients.isActive, filter.isActive),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(clients).where(condition).orderBy(asc(clients.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, clients, condition));
  }

  #restore(rows: readonly (typeof clients.$inferSelect)[]): Client[] {
    return rows.map((row) => this.loaded(row.id, () => restoreClient(row)));
  }
}

export class SqliteRoleRepository extends Repository<Role> implements RoleRepository {
  protected readonly mapping = roleMapping;

  get(id: number): Role | undefined {
    return this.byIds([id]).get(id);
  }

  byIds(ids: readonly number[]): Map<number, Role> {
    return byId(this.#restore(this.db.select().from(roles).where(inArray(roles.id, [...new Set(ids)])).all()));
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, roles, eq(roles.code, code)) > 0;
  }

  list(filter: SearchFilter): Paged<Role> {
    const condition = filter.search ? or(contains(roles.code, filter.search), contains(roles.name, filter.search)) : undefined;
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(roles).where(condition).orderBy(asc(roles.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, roles, condition));
  }

  #restore(rows: readonly (typeof roles.$inferSelect)[]): Role[] {
    const ids = rows.map((row) => row.id);
    const ofRole = groupBy(this.db.select().from(rates).where(inArray(rates.roleId, ids)).orderBy(asc(rates.id)).all(), (r) => r.roleId);
    return rows.map((row) => this.loaded(row.id, () => restoreRole(row, ofRole.get(row.id) ?? [])));
  }
}

export class SqliteMemberRepository extends Repository<Member> implements MemberRepository {
  protected readonly mapping = memberMapping;

  get(id: number): Member | undefined {
    return this.byIds([id]).get(id);
  }

  byIds(ids: readonly number[]): Map<number, Member> {
    return byId(this.#restore(this.db.select().from(members).where(inArray(members.id, [...new Set(ids)])).all()));
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, members, eq(members.code, code)) > 0;
  }

  list(filter: MemberFilter): Paged<Member> {
    const m = members;
    const condition = allOf([
      filter.search ? or(contains(m.code, filter.search), contains(m.name, filter.search), contains(m.email, filter.search)) : undefined,
      filter.roleId === undefined ? undefined : eq(m.roleId, filter.roleId),
      filter.isActive === undefined ? undefined : eq(m.isActive, filter.isActive),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(m).where(condition).orderBy(asc(m.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, m, condition));
  }

  withoutTimesheet(weekStart: DateOnly): Member[] {
    const handedIn = this.db
      .select({ one: sql`1` })
      .from(timesheets)
      .where(
        and(
          eq(timesheets.memberId, members.id),
          eq(timesheets.weekStart, weekStart),
          inArray(timesheets.status, ["Submitted", "Approved"] satisfies TimesheetStatus[]),
        ),
      );
    const condition = and(eq(members.isActive, true), notExists(handedIn));
    return this.#restore(this.db.select().from(members).where(condition).orderBy(asc(members.code)).all());
  }

  #restore(rows: readonly (typeof members.$inferSelect)[]): Member[] {
    return rows.map((row) => this.loaded(row.id, () => restoreMember(row)));
  }
}

export class SqliteProjectRepository extends Repository<Project> implements ProjectRepository {
  protected readonly mapping = projectMapping;

  get(id: number): Project | undefined {
    return this.byIds([id]).get(id);
  }

  byIds(ids: readonly number[]): Map<number, Project> {
    return byId(this.#restore(this.db.select().from(projects).where(inArray(projects.id, [...new Set(ids)])).all()));
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, projects, eq(projects.code, code)) > 0;
  }

  list(filter: ProjectFilter): Paged<Project> {
    const p = projects;
    const condition = allOf([
      filter.search ? or(contains(p.code, filter.search), contains(p.name, filter.search)) : undefined,
      filter.clientId === undefined ? undefined : eq(p.clientId, filter.clientId),
      filter.status === undefined ? undefined : eq(p.status, filter.status),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(p).where(condition).orderBy(asc(p.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, p, condition));
  }

  hours(projectIds: readonly number[]): Map<number, ProjectHours> {
    const hoursWhere = (condition: SQL) => sql<number>`sum(case when ${condition} then ${timeEntries.hours} else 0 end)`;
    const rows = this.db
      .select({
        projectId: timeEntries.projectId,
        approved: hoursWhere(sql`${timesheets.status} = 'Approved'`),
        submitted: hoursWhere(sql`${timesheets.status} = 'Submitted'`),
        draft: hoursWhere(sql`${timesheets.status} in ('Draft', 'Rejected')`),
        billable: hoursWhere(sql`${timesheets.status} = 'Approved' and ${timeEntries.billable} = 1`),
      })
      .from(timeEntries)
      .innerJoin(timesheets, eq(timesheets.id, timeEntries.timesheetId))
      .where(inArray(timeEntries.projectId, [...projectIds]))
      .groupBy(timeEntries.projectId)
      .all();
    return new Map(
      rows.map(({ projectId, ...h }) => [
        projectId,
        { approved: round(h.approved), submitted: round(h.submitted), draft: round(h.draft), billable: round(h.billable) },
      ]),
    );
  }

  #restore(rows: readonly (typeof projects.$inferSelect)[]): Project[] {
    return rows.map((row) => this.loaded(row.id, () => restoreProject(row)));
  }
}

export class SqliteTimesheetRepository extends Repository<Timesheet> implements TimesheetRepository {
  protected readonly mapping = timesheetMapping;

  get(id: number): Timesheet | undefined {
    return this.#first(eq(timesheets.id, id));
  }

  forWeek(memberId: number, weekStart: DateOnly): Timesheet | undefined {
    return this.#first(and(eq(timesheets.memberId, memberId), eq(timesheets.weekStart, weekStart)));
  }

  ofEntry(entryId: number): Timesheet | undefined {
    const entry = this.db.select({ timesheetId: timeEntries.timesheetId }).from(timeEntries).where(eq(timeEntries.id, entryId)).get();
    return entry ? this.get(entry.timesheetId) : undefined;
  }

  list(filter: TimesheetFilter): Paged<Timesheet> {
    const t = timesheets;
    const condition = allOf([
      filter.memberId === undefined ? undefined : eq(t.memberId, filter.memberId),
      filter.status === undefined ? undefined : eq(t.status, filter.status),
      filter.weekFrom === undefined ? undefined : gte(t.weekStart, filter.weekFrom),
      filter.weekTo === undefined ? undefined : lte(t.weekStart, filter.weekTo),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(t).where(condition).orderBy(desc(t.weekStart), asc(t.memberId)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, t, condition));
  }

  entry(entryId: number): EntryRecord | undefined {
    return this.#records(eq(timeEntries.id, entryId), 1, 0)[0];
  }

  entries(filter: EntryFilter): Paged<EntryRecord> {
    const condition = allOf([
      filter.memberId === undefined ? undefined : eq(timesheets.memberId, filter.memberId),
      filter.status === undefined ? undefined : eq(timesheets.status, filter.status),
      filter.projectId === undefined ? undefined : eq(timeEntries.projectId, filter.projectId),
      filter.from === undefined ? undefined : gte(timeEntries.date, filter.from),
      filter.to === undefined ? undefined : lte(timeEntries.date, filter.to),
      filter.billable === undefined ? undefined : eq(timeEntries.billable, filter.billable),
      filter.invoiced === undefined ? undefined : filter.invoiced ? isNotNull(billedEntries.id) : isNull(billedEntries.id),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const total = this.db
      .select({ value: sql<number>`count(*)` })
      .from(timeEntries)
      .innerJoin(timesheets, eq(timesheets.id, timeEntries.timesheetId))
      .leftJoin(billedEntries, eq(billedEntries.entryId, timeEntries.id))
      .where(condition)
      .get();
    return paged(this.#records(condition, size, offset), page, size, total?.value ?? 0);
  }

  billable(filter: BillableFilter): BillableEntry[] {
    return this.db
      .select({
        entryId: timeEntries.id,
        projectId: timeEntries.projectId,
        date: timeEntries.date,
        roleId: timeEntries.roleId,
        hours: timeEntries.hours,
      })
      .from(timeEntries)
      .innerJoin(timesheets, eq(timesheets.id, timeEntries.timesheetId))
      .leftJoin(billedEntries, eq(billedEntries.entryId, timeEntries.id))
      .where(
        allOf([
          eq(timesheets.status, "Approved"),
          eq(timeEntries.billable, true),
          isNull(billedEntries.id),
          lte(timeEntries.date, filter.to),
          filter.from === undefined ? undefined : gte(timeEntries.date, filter.from),
          filter.projectId === undefined ? undefined : eq(timeEntries.projectId, filter.projectId),
        ]),
      )
      .orderBy(asc(timeEntries.date), asc(timeEntries.id))
      .all();
  }

  #records(condition: SQL | undefined, limit: number, offset: number): EntryRecord[] {
    const rows = this.db
      .select({
        entry: timeEntries,
        memberId: timesheets.memberId,
        status: timesheets.status,
        memberCode: members.code,
        projectCode: projects.code,
        invoiceId: billedEntries.invoiceId,
      })
      .from(timeEntries)
      .innerJoin(timesheets, eq(timesheets.id, timeEntries.timesheetId))
      .innerJoin(members, eq(members.id, timesheets.memberId))
      .innerJoin(projects, eq(projects.id, timeEntries.projectId))
      .leftJoin(billedEntries, eq(billedEntries.entryId, timeEntries.id))
      .where(condition)
      .orderBy(desc(timeEntries.date), desc(timeEntries.id))
      .limit(limit)
      .offset(offset)
      .all();
    return rows.map(({ entry, ...row }) => ({ ...entry, ...row, status: row.status as TimesheetStatus }));
  }

  #first(condition: SQL | undefined): Timesheet | undefined {
    return this.#restore(this.db.select().from(timesheets).where(condition).limit(1).all())[0];
  }

  #restore(rows: readonly (typeof timesheets.$inferSelect)[]): Timesheet[] {
    const ids = rows.map((row) => row.id);
    const entries = groupBy(
      this.db.select().from(timeEntries).where(inArray(timeEntries.timesheetId, ids)).orderBy(asc(timeEntries.id)).all(),
      (e) => e.timesheetId,
    );
    return rows.map((row) => this.loaded(row.id, () => restoreTimesheet(row, entries.get(row.id) ?? [])));
  }
}

export class SqliteInvoiceRepository extends Repository<Invoice> implements InvoiceRepository {
  protected readonly mapping = invoiceMapping;

  get(id: number): Invoice | undefined {
    return this.#restore(this.db.select().from(invoices).where(eq(invoices.id, id)).all())[0];
  }

  issuedCount(): number {
    return countRows(this.db, invoices, isNotNull(invoices.number));
  }

  list(filter: InvoiceFilter): Paged<Invoice> {
    const i = invoices;
    const condition = allOf([
      filter.projectId === undefined ? undefined : eq(i.projectId, filter.projectId),
      filter.clientId === undefined ? undefined : eq(i.clientId, filter.clientId),
      filter.status === undefined ? undefined : eq(i.status, filter.status),
      filter.from === undefined ? undefined : gte(i.to, filter.from),
      filter.to === undefined ? undefined : lte(i.from, filter.to),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(i).where(condition).orderBy(desc(i.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, i, condition));
  }

  #restore(rows: readonly (typeof invoices.$inferSelect)[]): Invoice[] {
    const ids = rows.map((row) => row.id);
    const lines = groupBy(
      this.db.select().from(invoiceLines).where(inArray(invoiceLines.invoiceId, ids)).orderBy(asc(invoiceLines.id)).all(),
      (l) => l.invoiceId,
    );
    const billed = groupBy(
      this.db.select().from(billedEntries).where(inArray(billedEntries.invoiceId, ids)).orderBy(asc(billedEntries.id)).all(),
      (b) => b.invoiceId,
    );
    return rows.map((row) => this.loaded(row.id, () => restoreInvoice(row, lines.get(row.id) ?? [], billed.get(row.id) ?? [])));
  }
}

export function createRepositories(context: RepositoryContext): Repositories {
  return {
    clients: new SqliteClientRepository(context),
    roles: new SqliteRoleRepository(context),
    members: new SqliteMemberRepository(context),
    projects: new SqliteProjectRepository(context),
    timesheets: new SqliteTimesheetRepository(context),
    invoices: new SqliteInvoiceRepository(context),
    audit: new SqliteAuditRepository(context.db),
  };
}
