import { z } from "zod";
import { dateOf, type DateOnly } from "../../domain/common/dates.js";
import { sumBy } from "../../domain/common/numbers.js";
import { priceEntries, type Bill, type BillLine } from "../../domain/invoices/billing.js";
import { Invoice, InvoiceStatuses, type InvoiceState, type InvoiceStatus } from "../../domain/invoices/invoice.js";
import { mapPage, type Paged } from "../common/paging.js";
import type { Transaction } from "../common/ports.js";
import { checkDateRange, date, id, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Repositories } from "../repositories.js";

const generateRequest = object({ projectId: id(), from: date(), to: date() }).superRefine((value, ctx) =>
  checkDateRange(value.from, value.to, ctx, "to", "from"),
);

const discardRequest = object({ reason: text(Invoice.ReasonMaxLength) });

const previewQuery = z
  .object({ from: query.requiredDate(), to: query.requiredDate() })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

const unbilledQuery = z.object({ to: query.date() });

const invoiceQuery = z
  .object({
    projectId: query.id(),
    clientId: query.id(),
    status: query.oneOf(InvoiceStatuses),
    from: query.date(),
    to: query.date(),
    ...pagingShape,
  })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export interface InvoiceDto extends Omit<InvoiceState, "version"> {
  projectCode: string;
  clientCode: string;
  allowedTransitions: InvoiceStatus[];
}

export interface InvoiceDetailsDto extends InvoiceDto {
  lines: BillLine[];
  entryIds: number[];
}

export interface PreviewDto extends Bill {
  projectId: number;
  from: DateOnly;
  to: DateOnly;
  entries: number;
}

export interface UnbilledDto {
  to: DateOnly;
  hours: number;
  amount: number;
  projects: {
    projectId: number;
    projectCode: string;
    clientCode: string;
    oldestEntry: DateOnly;
    hours: number;
    amount: number;
    /** Hours without a rate, which cannot be billed yet. */
    unpricedHours: number;
  }[];
}

export class InvoiceService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<InvoiceDto> {
    const filter = parse(invoiceQuery, input);
    return this.#uow.read((tx) => mapPage(tx.invoices.list(filter), (invoice) => invoiceDto(tx, invoice)));
  }

  get(id: number): InvoiceDetailsDto {
    return this.#uow.read((tx) => describe(tx, found(tx.invoices.get(id), "Invoice", id)));
  }

  preview(projectId: number, input: unknown): PreviewDto {
    const period = parse(previewQuery, input);
    return this.#uow.read((tx) => {
      const project = found(tx.projects.get(projectId), "Project", projectId);
      const entries = tx.timesheets.billable({ projectId, ...period });
      return { projectId, ...period, entries: entries.length, ...priceEntries(entries, project.clientId, rolesOf(tx, entries)) };
    });
  }

  /** Bills the project's approved billable time of the period that is on no other invoice. */
  generate(actor: string, input: unknown): Promise<InvoiceDetailsDto> {
    const { projectId, from, to } = parse(generateRequest, input);
    return this.#uow.write(actor, (tx) => {
      const project = found(tx.projects.get(projectId), "Project", projectId);
      const entries = tx.timesheets.billable({ projectId, from, to });
      const bill = priceEntries(entries, project.clientId, rolesOf(tx, entries));
      const invoice = tx.invoices.add(Invoice.generate(project, { from, to }, entries, bill, tx.actor, tx.now));
      tx.save();
      return describe(tx, invoice);
    });
  }

  issue(actor: string, id: number): Promise<InvoiceDetailsDto> {
    return this.#change(actor, id, (invoice, tx) => invoice.issue(tx.invoices.issuedCount() + 1, tx.now));
  }

  discard(actor: string, id: number, input: unknown): Promise<InvoiceDetailsDto> {
    const { reason } = parse(discardRequest, input);
    return this.#change(actor, id, (invoice) => invoice.discard(reason));
  }

  /** Approved work waiting to be billed, per project, at the rates that would apply. */
  unbilled(input: unknown): UnbilledDto {
    const request = parse(unbilledQuery, input);
    return this.#uow.read((tx) => {
      const to = request.to ?? dateOf(tx.now);
      const entries = tx.timesheets.billable({ to });
      const roles = rolesOf(tx, entries);
      const groups = Map.groupBy(entries, (e) => e.projectId);
      const projects = tx.projects.byIds([...groups.keys()]);
      const rows = [...groups].map(([projectId, group]) => {
        const project = found(projects.get(projectId), "Project", projectId);
        const bill = priceEntries(group, project.clientId, roles);
        return {
          projectId,
          projectCode: project.code,
          clientCode: tx.clients.get(project.clientId)?.code ?? "",
          oldestEntry: group.reduce((oldest, e) => (e.date < oldest ? e.date : oldest), to),
          hours: bill.hours,
          amount: bill.amount,
          unpricedHours: sumBy(bill.missingRates, (m) => m.hours),
        };
      });
      rows.sort((a, b) => (a.projectCode < b.projectCode ? -1 : 1));
      return { to, hours: sumBy(rows, (r) => r.hours), amount: sumBy(rows, (r) => r.amount), projects: rows };
    });
  }

  #change(actor: string, id: number, change: (invoice: Invoice, tx: Transaction<Repositories>) => void): Promise<InvoiceDetailsDto> {
    return this.#uow.write(actor, (tx) => {
      const invoice = found(tx.invoices.get(id), "Invoice", id);
      change(invoice, tx);
      return describe(tx, invoice);
    });
  }
}

function rolesOf(tx: Transaction<Repositories>, entries: readonly { roleId: number }[]) {
  return tx.roles.byIds(entries.map((e) => e.roleId));
}

function describe(tx: Transaction<Repositories>, invoice: Invoice): InvoiceDetailsDto {
  const roles = tx.roles.byIds(invoice.lines.map((l) => l.state.roleId));
  return {
    ...invoiceDto(tx, invoice),
    lines: invoice.lines.map(({ state }) => ({ ...state, roleCode: roles.get(state.roleId)?.code ?? "" })),
    entryIds: invoice.billed.map((b) => b.entryId),
  };
}

function invoiceDto(tx: Transaction<Repositories>, invoice: Invoice): InvoiceDto {
  const { version: _version, ...state } = invoice.state;
  return {
    ...state,
    id: invoice.id,
    projectCode: tx.projects.get(state.projectId)?.code ?? "",
    clientCode: tx.clients.get(state.clientId)?.code ?? "",
    allowedTransitions: invoice.allowedTransitions,
  };
}
