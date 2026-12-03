import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, ok, problem } from "../support/client.js";
import { startApp, type Setup, type TestApp } from "../support/harness.js";

describe("invoices", () => {
  let t: TestApp;
  let s: Setup;

  beforeEach(async () => {
    t = await startApp();
    s = await t.api.setup();
  });

  afterEach(async () => {
    await t.close();
  });

  it("bill approved billable time, a line per role", async () => {
    const manager = await t.api.role(1_100, { code: "PM" });
    const lead = await t.api.member(manager.id);
    await t.api.approvedWeek(s, "2026-03-09", "2026-03-10");
    const support = await t.api.log({ memberId: lead.id, projectId: s.projectId }, { date: "2026-03-09", hours: 2 });
    await t.api.log({ memberId: lead.id, projectId: s.projectId }, { date: "2026-03-10", hours: 3, billable: false });
    await t.api.approve(support.timesheetId);
    await t.api.log(s);
    const invoice = await t.api.invoice(s.projectId);
    expect(invoice).toMatchObject({ status: "Draft", number: null, hours: 18, amount: 15_000, from: "2026-03-01", to: "2026-03-31" });
    expect(invoice.lines.map((l: any) => [l.roleId, l.hourlyRate, l.hours, l.amount]).sort()).toEqual([
      [s.roleId, 800, 16, 12_800],
      [manager.id, 1_100, 2, 2_200],
    ]);
    expect(invoice.entryIds).toHaveLength(3);
    expect(t.events.received("InvoiceGenerated")).toMatchObject([{ invoiceId: invoice.id, projectId: s.projectId, amount: 15_000 }]);
  });

  it("never bill the same time twice", async () => {
    await t.api.approvedWeek(s, "2026-03-09");
    await t.api.invoice(s.projectId);
    expect(problem(await t.api.postInvoice(s.projectId), 422).code).toBe("nothing_to_bill");
    await t.api.approvedWeek(s, "2026-03-16");
    expect(await t.api.invoice(s.projectId)).toMatchObject({ hours: 8, lines: [{ hours: 8 }] });
    const entries = (await t.client.getOk("/api/time-entries?invoiced=true")).items;
    expect(new Set(entries.map((e: any) => e.invoiceId)).size).toBe(2);
  });

  it("take only time within the period", async () => {
    await t.api.approvedWeek(s, "2026-02-27", "2026-02-28", "2026-03-01");
    expect(await t.api.invoice(s.projectId, { from: "2026-02-28", to: "2026-02-28" })).toMatchObject({ hours: 8 });
    expect(await t.api.invoice(s.projectId, { from: "2026-02-01" })).toMatchObject({ hours: 16 });
  });

  it("keep the rate that applied on the day of the work", async () => {
    await t.api.approvedWeek(s, "2026-03-09", "2026-03-10");
    created(await t.api.postRate(s.roleId, 1_000, { effectiveFrom: "2026-03-10" }));
    const invoice = await t.api.invoice(s.projectId);
    expect(invoice.lines.map((l: any) => l.hourlyRate)).toEqual([800, 1_000]);
    created(await t.api.postRate(s.roleId, 1, { effectiveFrom: "2026-03-09" }));
    expect((await t.client.getOk(`/api/invoices/${invoice.id}`)).amount).toBe(14_400);
  });

  it("use the role the member had when the time was logged", async () => {
    const week = await t.api.log(s);
    const manager = await t.api.role(1_100);
    const details = { name: "Employee 001", email: "employee001@example.com", roleId: manager.id, dailyLimit: 8 };
    ok(await t.client.put(`/api/members/${s.memberId}`, details));
    await t.api.approve(week.timesheetId);
    expect((await t.api.invoice(s.projectId)).lines).toMatchObject([{ roleId: s.roleId, hourlyRate: 800 }]);
  });

  it("wait for a missing rate", async () => {
    const role = await t.api.role(null, { code: "QA" });
    const tester = { memberId: (await t.api.member(role.id)).id, projectId: s.projectId };
    await t.api.approve((await t.api.log(tester)).timesheetId);
    const body = problem(await t.api.postInvoice(s.projectId), 422);
    expect(body).toMatchObject({ code: "rate_missing", missingRates: [{ roleCode: "QA", from: "2026-03-16", to: "2026-03-16", hours: 8 }] });
    expect((await t.client.getOk("/api/unbilled")).projects).toMatchObject([{ hours: 0, unpricedHours: 8 }]);
    created(await t.api.postRate(role.id, 600));
    expect((await t.api.invoice(s.projectId)).amount).toBe(4_800);
  });

  it("are previewed without being made", async () => {
    await t.api.approvedWeek(s, "2026-03-09");
    const preview = await t.client.getOk(`/api/projects/${s.projectId}/invoice-preview?from=2026-03-01&to=2026-03-31`);
    expect(preview).toMatchObject({ entries: 1, hours: 8, amount: 6_400, missingRates: [] });
    expect((await t.client.getOk("/api/invoices")).totalCount).toBe(0);
  });

  it("are numbered in order of issue and then final", async () => {
    await t.api.approvedWeek(s, "2026-03-09");
    await t.api.approvedWeek(s, "2026-03-16");
    const first = await t.api.invoice(s.projectId, { to: "2026-03-15" });
    const second = await t.api.invoice(s.projectId);
    const issue = async (id: number) => ok(await t.client.post(`/api/invoices/${id}/issue`));
    expect(await issue(second.id)).toMatchObject({ number: "INV-00001", status: "Issued", issuedOn: "2026-03-18" });
    expect((await issue(first.id)).number).toBe("INV-00002");
    problem(await t.client.post(`/api/invoices/${first.id}/issue`), 409);
    problem(await t.client.post(`/api/invoices/${first.id}/discard`, { reason: "Mistake" }), 409);
  });

  it("free their time when a draft is discarded", async () => {
    await t.api.approvedWeek(s, "2026-03-09");
    const draft = await t.api.invoice(s.projectId);
    const discarded = ok(await t.client.post(`/api/invoices/${draft.id}/discard`, { reason: "Wrong period" }));
    expect(discarded).toMatchObject({ status: "Discarded", discardReason: "Wrong period", amount: 6_400, entryIds: [] });
    expect((await t.api.invoice(s.projectId)).entryIds).toEqual(draft.entryIds);
  });

  it("are filtered", async () => {
    await t.api.approvedWeek(s, "2026-03-09");
    await t.api.approvedWeek(s, "2026-03-16");
    await t.api.invoice(s.projectId, { to: "2026-03-15" });
    const last = await t.api.invoice(s.projectId, { from: "2026-03-16" });
    ok(await t.client.post(`/api/invoices/${last.id}/issue`));
    const found = async (filter: string) => (await t.client.getOk(`/api/invoices?${filter}`)).items.map((i: any) => i.id);
    expect(await found("status=issued")).toEqual([last.id]);
    expect(await found(`clientId=${s.clientId}&from=2026-03-16`)).toEqual([last.id]);
    expect(await found("to=2026-03-15")).toHaveLength(1);
    expect(await found(`projectId=${s.projectId + 1}`)).toEqual([]);
  });

  it("leave a list of what is still to be billed", async () => {
    const other = await t.api.project(s.clientId, { code: "AAA" });
    await t.api.approvedWeek(s, "2026-03-09", "2026-03-10");
    await t.api.approvedWeek({ ...s, projectId: other.id }, "2026-03-02");
    const all = await t.client.getOk("/api/unbilled");
    expect([all.to, all.hours, all.amount]).toEqual(["2026-03-18", 24, 19_200]);
    expect(all.projects.map((p: any) => [p.projectId, p.hours, p.oldestEntry])).toEqual([
      [other.id, 8, "2026-03-02"],
      [s.projectId, 16, "2026-03-09"],
    ]);
    expect((await t.client.getOk("/api/unbilled?to=2026-03-08")).projects).toHaveLength(1);
    await t.api.invoice(s.projectId);
    expect((await t.client.getOk("/api/unbilled")).projects).toHaveLength(1);
  });
});
