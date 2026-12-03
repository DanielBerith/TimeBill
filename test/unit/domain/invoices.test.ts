import { describe, expect, it } from "vitest";
import { BusinessRuleError, InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { priceEntries, type BillableEntry } from "../../../src/domain/invoices/billing.js";
import { Invoice } from "../../../src/domain/invoices/invoice.js";
import { billable, brokenRule, Now, project, rate, role } from "../support/test-data.js";

const developer = role("DEV", [rate(800), rate(900, "2026-03-01"), rate(750, "2026-01-01", { clientId: 7 })], 1);
const manager = role("PM", [rate(1_100, "2026-02-01")], 2);
const roles = new Map([
  [1, developer],
  [2, manager],
]);
const period = { from: "2026-02-01", to: "2026-03-31" };

describe("pricing time", () => {
  it("gives a line per role", () => {
    const bill = priceEntries([billable(3), billable(2, "2026-03-10", 2), billable(4.25)], 1, roles);
    expect(bill).toEqual({
      lines: [
        { roleId: 1, roleCode: "DEV", hourlyRate: 900, hours: 7.25, amount: 6_525 },
        { roleId: 2, roleCode: "PM", hourlyRate: 1_100, hours: 2, amount: 2_200 },
      ],
      hours: 9.25,
      amount: 8_725,
      missingRates: [],
    });
  });

  it("splits a role whose rate changed within the period", () => {
    const { lines } = priceEntries([billable(1, "2026-03-01"), billable(2, "2026-02-28")], 1, roles);
    expect(lines.map((l) => [l.hourlyRate, l.hours])).toEqual([
      [800, 2],
      [900, 1],
    ]);
  });

  it("uses the client's own rate", () => {
    expect(priceEntries([billable(2)], 7, roles).amount).toBe(1_500);
  });

  it("rounds each line to cents", () => {
    const odd = new Map([[1, role("DEV", [rate(333.33)])]]);
    expect(priceEntries([billable(0.25), billable(0.5)], 1, odd).amount).toBe(250);
  });

  it("lists time without a rate instead of billing it", () => {
    const bill = priceEntries([billable(2), billable(3, "2026-01-20", 2), billable(1, "2026-01-05", 2)], 1, roles);
    expect([bill.hours, bill.amount]).toEqual([2, 1_800]);
    expect(bill.missingRates).toEqual([{ roleCode: "PM", from: "2026-01-05", to: "2026-01-20", hours: 4 }]);
  });

  it("gives an empty bill for no time", () => {
    expect(priceEntries([], 1, roles)).toEqual({ lines: [], hours: 0, amount: 0, missingRates: [] });
  });
});

describe("an invoice", () => {
  const generate = (entries: BillableEntry[]) =>
    Invoice.generate(project(), period, entries, priceEntries(entries, 1, roles), "user2", Now);

  it("starts as a draft that holds its entries", () => {
    const entries = [billable(3), billable(2, "2026-03-10", 2)];
    const invoice = generate(entries);
    invoice.assignId(5);
    expect(invoice.state).toMatchObject({ status: "Draft", number: null, hours: 5, amount: 4_900, createdBy: "user2" });
    expect(invoice.billed.map((b) => b.entryId)).toEqual(entries.map((e) => e.entryId));
    expect(invoice.dequeueEvents()).toMatchObject([{ type: "InvoiceGenerated", invoiceId: 5, projectCode: "P-1", hours: 5, amount: 4_900 }]);
  });

  it("needs time to bill and a rate for all of it", () => {
    expect(brokenRule(() => generate([]))).toBe("nothing_to_bill");
    let error: unknown;
    try {
      generate([billable(3), billable(1, "2026-01-05", 2)]);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(BusinessRuleError);
    expect(error).toMatchObject({ code: "rate_missing", extensions: { missingRates: [{ roleCode: "PM", hours: 1 }] } });
  });

  it("gets its number and date when issued, and is final then", () => {
    const invoice = generate([billable(3)]);
    invoice.issue(42, Now);
    expect(invoice.state).toMatchObject({ status: "Issued", number: "INV-00042", issuedOn: "2026-03-18" });
    expect(invoice.allowedTransitions).toEqual([]);
    expect(() => invoice.issue(43, Now)).toThrow(InvalidStatusTransitionError);
    expect(() => invoice.discard("Mistake")).toThrow(InvalidStatusTransitionError);
  });

  it("lets go of its entries when discarded, but keeps its lines", () => {
    const invoice = generate([billable(3)]);
    expect(brokenRule(() => invoice.discard(" "))).toBe("required");
    invoice.discard("Wrong period");
    expect(invoice.state).toMatchObject({ status: "Discarded", discardReason: "Wrong period", number: null });
    expect([invoice.billed.length, invoice.lines.length]).toEqual([0, 1]);
  });
});
