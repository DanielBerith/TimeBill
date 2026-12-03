import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    changes: text("changes").notNull(),
    actor: text("actor").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("ix_audit_entries_entity").on(t.entityType, t.entityId), index("ix_audit_entries_occurred_at").on(t.occurredAt)],
);

export const clients = sqliteTable(
  "clients",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_clients_code").on(t.code)],
);

export const roles = sqliteTable(
  "roles",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_roles_code").on(t.code)],
);

export const rates = sqliteTable(
  "rates",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    roleId: integer("role_id")
      .notNull()
      .references(() => roles.id),
    clientId: integer("client_id").references(() => clients.id),
    hourlyRate: real("hourly_rate").notNull(),
    effectiveFrom: text("effective_from").notNull(),
    effectiveTo: text("effective_to"),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_rates_scope").on(t.roleId, t.clientId, t.effectiveFrom)],
);

export const members = sqliteTable(
  "members",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    roleId: integer("role_id")
      .notNull()
      .references(() => roles.id),
    dailyLimit: real("daily_limit").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_members_code").on(t.code)],
);

export const projects = sqliteTable(
  "projects",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id),
    budgetHours: real("budget_hours").notNull(),
    alertPercent: real("alert_percent").notNull(),
    status: text("status").notNull(),
    closedAt: text("closed_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_projects_code").on(t.code), index("ix_projects_client").on(t.clientId)],
);

export const timesheets = sqliteTable(
  "timesheets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id),
    weekStart: text("week_start").notNull(),
    status: text("status").notNull(),
    submittedAt: text("submitted_at"),
    submittedBy: text("submitted_by"),
    decidedAt: text("decided_at"),
    decidedBy: text("decided_by"),
    rejectionReason: text("rejection_reason"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_timesheets_member_week").on(t.memberId, t.weekStart), index("ix_timesheets_status").on(t.status)],
);

export const timeEntries = sqliteTable(
  "time_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    timesheetId: integer("timesheet_id")
      .notNull()
      .references(() => timesheets.id),
    date: text("date").notNull(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id),
    roleId: integer("role_id")
      .notNull()
      .references(() => roles.id),
    hours: real("hours").notNull(),
    billable: integer("billable", { mode: "boolean" }).notNull(),
    note: text("note"),
  },
  (t) => [index("ix_time_entries_timesheet").on(t.timesheetId), index("ix_time_entries_project_date").on(t.projectId, t.date)],
);

export const invoices = sqliteTable(
  "invoices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    number: text("number"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id),
    from: text("period_from").notNull(),
    to: text("period_to").notNull(),
    status: text("status").notNull(),
    hours: real("hours").notNull(),
    amount: real("amount").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    issuedOn: text("issued_on"),
    discardReason: text("discard_reason"),
  },
  (t) => [uniqueIndex("ux_invoices_number").on(t.number), index("ix_invoices_project").on(t.projectId)],
);

export const invoiceLines = sqliteTable(
  "invoice_lines",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    invoiceId: integer("invoice_id")
      .notNull()
      .references(() => invoices.id),
    roleId: integer("role_id")
      .notNull()
      .references(() => roles.id),
    hourlyRate: real("hourly_rate").notNull(),
    hours: real("hours").notNull(),
    amount: real("amount").notNull(),
  },
  (t) => [index("ix_invoice_lines_invoice").on(t.invoiceId)],
);

export const billedEntries = sqliteTable(
  "billed_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    invoiceId: integer("invoice_id")
      .notNull()
      .references(() => invoices.id),
    entryId: integer("entry_id")
      .notNull()
      .references(() => timeEntries.id),
  },
  (t) => [uniqueIndex("ux_billed_entries_entry").on(t.entryId), index("ix_billed_entries_invoice").on(t.invoiceId)],
);
