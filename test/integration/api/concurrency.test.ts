import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApp, type Setup, type TestApp } from "../support/harness.js";

const count = (responses: { status: number }[], status: number) => responses.filter((r) => r.status === status).length;

describe("requests at the same moment", () => {
  let t: TestApp;
  let s: Setup;

  beforeEach(async () => {
    t = await startApp();
    s = await t.api.setup();
  });

  afterEach(async () => {
    await t.close();
  });

  it("bill time once", async () => {
    await t.api.approvedWeek(s, "2026-03-09");
    const responses = await Promise.all(Array.from({ length: 5 }, () => t.api.postInvoice(s.projectId)));
    expect([count(responses, 201), count(responses, 422)]).toEqual([1, 4]);
  });

  it("stay within the daily limit and on one timesheet", async () => {
    const responses = await Promise.all(Array.from({ length: 6 }, () => t.api.postEntry(s, { hours: 2 })));
    expect([count(responses, 201), count(responses, 422)]).toEqual([4, 2]);
    expect((await t.client.getOk("/api/timesheets")).items.map((sheet: any) => sheet.hours)).toEqual([8]);
  });

  it("approve a timesheet once", async () => {
    const entry = await t.api.log(s);
    await t.api.step(entry.timesheetId, "submit");
    const responses = await Promise.all(Array.from({ length: 4 }, (_, i) => t.api.as(`user${i}`).step(entry.timesheetId, "approve")));
    expect([count(responses, 200), count(responses, 409)]).toEqual([1, 3]);
    expect(t.events.received("TimesheetApproved")).toHaveLength(1);
  });

  it("never give two invoices one number", async () => {
    await t.api.approvedWeek(s, "2026-03-09");
    await t.api.approvedWeek(s, "2026-03-16");
    const drafts = [await t.api.invoice(s.projectId, { to: "2026-03-15" }), await t.api.invoice(s.projectId)];
    const issued = await Promise.all(drafts.map((draft) => t.client.post(`/api/invoices/${draft.id}/issue`)));
    expect(issued.map((r) => r.body.number).sort()).toEqual(["INV-00001", "INV-00002"]);
  });
});
