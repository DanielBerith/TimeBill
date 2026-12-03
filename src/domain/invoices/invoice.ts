import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { StatusTransitions } from "../common/status-transitions.js";
import type { Project } from "../projects/project.js";
import type { Bill, BillableEntry, BillLine } from "./billing.js";

export const InvoiceStatuses = ["Draft", "Issued", "Discarded"] as const;
export type InvoiceStatus = (typeof InvoiceStatuses)[number];

export interface InvoiceState {
  id: number;
  version: number;
  number: string | null;
  projectId: number;
  clientId: number;
  from: DateOnly;
  to: DateOnly;
  status: InvoiceStatus;
  hours: number;
  amount: number;
  createdBy: string;
  createdAt: Date;
  issuedOn: DateOnly | null;
  discardReason: string | null;
}

export interface InvoiceGenerated extends DomainEvent {
  readonly type: "InvoiceGenerated";
  readonly invoiceId: number;
  readonly projectId: number;
  readonly projectCode: string;
  readonly from: DateOnly;
  readonly to: DateOnly;
  readonly hours: number;
  readonly amount: number;
}

export class InvoiceLine extends Entity {
  readonly state: Readonly<Omit<BillLine, "roleCode">>;

  constructor(id: number, state: Omit<BillLine, "roleCode">) {
    super(id);
    this.state = state;
  }
}

/** Ties a time entry to the invoice that bills it. The database allows one per entry. */
export class BilledEntry extends Entity {
  readonly entryId: number;

  constructor(id: number, entryId: number) {
    super(id);
    this.entryId = entryId;
  }
}

/** A discarded draft lets go of its entries, so they can be billed again. */
export class Invoice extends AggregateRoot {
  static readonly ReasonMaxLength = 300;
  static readonly Transitions = new StatusTransitions<InvoiceStatus>("Invoice", InvoiceStatuses).allow("Draft", "Issued", "Discarded");

  readonly state: Readonly<InvoiceState>;
  readonly #state: InvoiceState;
  readonly lines: readonly InvoiceLine[];
  #billed: BilledEntry[];

  private constructor(state: InvoiceState, lines: readonly InvoiceLine[], billed: readonly BilledEntry[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.lines = lines;
    this.#billed = [...billed];
  }

  static generate(
    project: Project,
    period: { from: DateOnly; to: DateOnly },
    entries: readonly BillableEntry[],
    bill: Bill,
    actor: string,
    now: Date,
  ): Invoice {
    if (entries.length === 0) {
      throw new BusinessRuleError(
        "nothing_to_bill",
        `Project ${project.code} has no approved billable time from ${period.from} to ${period.to} that is not billed yet.`,
      );
    }
    const [missing] = bill.missingRates;
    if (missing) {
      throw new BusinessRuleError("rate_missing", `${missing.roleCode} has no rate for time logged from ${missing.from} to ${missing.to}.`, {
        extensions: { missingRates: bill.missingRates },
      });
    }
    const invoice = new Invoice(
      {
        id: 0,
        version: 0,
        number: null,
        projectId: project.id,
        clientId: project.clientId,
        from: period.from,
        to: period.to,
        status: "Draft",
        hours: bill.hours,
        amount: bill.amount,
        createdBy: actor,
        createdAt: now,
        issuedOn: null,
        discardReason: null,
      },
      bill.lines.map(({ roleCode: _code, ...line }) => new InvoiceLine(0, line)),
      entries.map((entry) => new BilledEntry(0, entry.entryId)),
    );
    invoice.raise((): InvoiceGenerated => ({
      type: "InvoiceGenerated",
      occurredAt: now,
      invoiceId: invoice.id,
      projectId: project.id,
      projectCode: project.code,
      from: period.from,
      to: period.to,
      hours: bill.hours,
      amount: bill.amount,
    }));
    return invoice;
  }

  static restore(state: InvoiceState, lines: readonly InvoiceLine[], billed: readonly BilledEntry[]): Invoice {
    return new Invoice(state, lines, billed);
  }

  get billed(): readonly BilledEntry[] {
    return this.#billed;
  }

  get allowedTransitions(): InvoiceStatus[] {
    return Invoice.Transitions.allowedFrom(this.#state.status);
  }

  issue(sequence: number, now: Date): void {
    this.#changeStatus("Issued");
    this.#state.number = `INV-${String(sequence).padStart(5, "0")}`;
    this.#state.issuedOn = dateOf(now);
  }

  discard(reason: string): void {
    const text = Guard.text(reason, "Reason", Invoice.ReasonMaxLength);
    this.#changeStatus("Discarded");
    this.#state.discardReason = text;
    this.#billed = [];
  }

  #changeStatus(to: InvoiceStatus): void {
    Invoice.Transitions.ensureCanTransition(this.#state.status, to);
    this.#state.status = to;
  }
}
