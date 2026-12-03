import { Client } from "../../domain/clients/client.js";
import { BilledEntry, Invoice, InvoiceLine, type InvoiceStatus } from "../../domain/invoices/invoice.js";
import { Member } from "../../domain/members/member.js";
import { Project, type ProjectStatus } from "../../domain/projects/project.js";
import { Rate, Role } from "../../domain/roles/role.js";
import { TimeEntry } from "../../domain/timesheets/time-entry.js";
import { Timesheet, type TimesheetStatus } from "../../domain/timesheets/timesheet.js";
import type { AggregateMapping, ChildMapping } from "./change-tracker.js";
import { toDate, toIso } from "./repository.js";
import { billedEntries, clients, invoiceLines, invoices, members, projects, rates, roles, timeEntries, timesheets } from "./schema.js";

export const clientMapping: AggregateMapping<Client> = {
  entityType: "Client",
  table: clients,
  row: (client) => {
    const { id: _id, version: _version, ...s } = client.state;
    return { ...s, createdAt: s.createdAt.toISOString() };
  },
};

export function restoreClient(row: typeof clients.$inferSelect): Client {
  return Client.restore({ ...row, createdAt: new Date(row.createdAt) });
}

const rateMapping: ChildMapping<Role> = {
  entityType: "Rate",
  table: rates,
  rows: (role) =>
    role.rates.map((rate) => ({ entity: rate, row: { roleId: role.id, ...rate.state, createdAt: rate.state.createdAt.toISOString() } })),
};

export const roleMapping: AggregateMapping<Role> = {
  entityType: "Role",
  table: roles,
  row: (role) => ({ code: role.state.code, name: role.state.name, createdAt: role.state.createdAt.toISOString() }),
  children: [rateMapping],
};

export function restoreRole(row: typeof roles.$inferSelect, rateRows: readonly (typeof rates.$inferSelect)[]): Role {
  return Role.restore(
    { ...row, createdAt: new Date(row.createdAt) },
    rateRows.map(({ id, roleId: _role, ...rate }) => new Rate(id, { ...rate, createdAt: new Date(rate.createdAt) })),
  );
}

export const memberMapping: AggregateMapping<Member> = {
  entityType: "Member",
  table: members,
  row: (member) => {
    const { id: _id, version: _version, ...s } = member.state;
    return { ...s, createdAt: s.createdAt.toISOString() };
  },
};

export function restoreMember(row: typeof members.$inferSelect): Member {
  return Member.restore({ ...row, createdAt: new Date(row.createdAt) });
}

export const projectMapping: AggregateMapping<Project> = {
  entityType: "Project",
  table: projects,
  row: (project) => {
    const { id: _id, version: _version, ...s } = project.state;
    return { ...s, closedAt: toIso(s.closedAt), createdAt: s.createdAt.toISOString() };
  },
};

export function restoreProject(row: typeof projects.$inferSelect): Project {
  return Project.restore({
    ...row,
    status: row.status as ProjectStatus,
    closedAt: toDate(row.closedAt),
    createdAt: new Date(row.createdAt),
  });
}

const entryMapping: ChildMapping<Timesheet> = {
  entityType: "TimeEntry",
  table: timeEntries,
  rows: (timesheet) => timesheet.entries.map((entry) => ({ entity: entry, row: { timesheetId: timesheet.id, ...entry.state } })),
};

export const timesheetMapping: AggregateMapping<Timesheet> = {
  entityType: "Timesheet",
  table: timesheets,
  row: (timesheet) => {
    const { id: _id, version: _version, ...s } = timesheet.state;
    return { ...s, submittedAt: toIso(s.submittedAt), decidedAt: toIso(s.decidedAt), createdAt: s.createdAt.toISOString() };
  },
  children: [entryMapping],
};

export function restoreTimesheet(row: typeof timesheets.$inferSelect, entryRows: readonly (typeof timeEntries.$inferSelect)[]): Timesheet {
  return Timesheet.restore(
    {
      ...row,
      status: row.status as TimesheetStatus,
      submittedAt: toDate(row.submittedAt),
      decidedAt: toDate(row.decidedAt),
      createdAt: new Date(row.createdAt),
    },
    entryRows.map(({ id, timesheetId: _timesheet, ...entry }) => new TimeEntry(id, entry)),
  );
}

const lineMapping: ChildMapping<Invoice> = {
  entityType: "InvoiceLine",
  table: invoiceLines,
  rows: (invoice) => invoice.lines.map((line) => ({ entity: line, row: { invoiceId: invoice.id, ...line.state } })),
};

const billedMapping: ChildMapping<Invoice> = {
  entityType: "BilledEntry",
  table: billedEntries,
  rows: (invoice) => invoice.billed.map((billed) => ({ entity: billed, row: { invoiceId: invoice.id, entryId: billed.entryId } })),
};

export const invoiceMapping: AggregateMapping<Invoice> = {
  entityType: "Invoice",
  table: invoices,
  row: (invoice) => {
    const { id: _id, version: _version, ...s } = invoice.state;
    return { ...s, createdAt: s.createdAt.toISOString() };
  },
  children: [lineMapping, billedMapping],
};

export function restoreInvoice(
  row: typeof invoices.$inferSelect,
  lines: readonly (typeof invoiceLines.$inferSelect)[],
  billed: readonly (typeof billedEntries.$inferSelect)[],
): Invoice {
  return Invoice.restore(
    { ...row, status: row.status as InvoiceStatus, createdAt: new Date(row.createdAt) },
    lines.map(({ id, invoiceId: _invoice, ...line }) => new InvoiceLine(id, line)),
    billed.map(({ id, entryId }) => new BilledEntry(id, entryId)),
  );
}
