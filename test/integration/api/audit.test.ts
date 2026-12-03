import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type Setup, type TestApp } from "../support/harness.js";

describe("the audit trail", () => {
  let t: TestApp;
  let s: Setup;

  beforeEach(async () => {
    t = await startApp();
    s = await t.api.setup();
  });

  afterEach(async () => {
    await t.close();
  });

  async function audit(query: string): Promise<any[]> {
    return (await t.client.getOk(`/api/audit?${query}&pageSize=100`)).items;
  }

  it("records a timesheet's steps with who took them", async () => {
    const entry = await t.api.as("user5").log(s);
    ok(await t.api.as("user5").step(entry.timesheetId, "submit"));
    ok(await t.api.as("user2").step(entry.timesheetId, "approve"));
    const entries = await audit(`entityType=Timesheet&entityId=${entry.timesheetId}`);
    expect(entries.map((e) => [e.summary, e.actor])).toEqual([
      ["Status changed from Submitted to Approved", "user2"],
      ["Status changed from Draft to Submitted", "user5"],
      ["Timesheet created", "user5"],
    ]);
  });

  it("keeps what an entry was before it changed or was removed", async () => {
    const entry = await t.api.log(s);
    ok(await t.client.put(`/api/time-entries/${entry.id}`, { projectId: s.projectId, date: "2026-03-16", hours: 6 }));
    ok(await t.api.as("user3").client.delete(`/api/time-entries/${entry.id}`), 204);
    const entries = await audit(`entityType=TimeEntry&entityId=${entry.id}`);
    expect(entries.map((e) => e.summary)).toEqual(["TimeEntry deleted", "Changed hours", "TimeEntry created"]);
    expect(entries[1].changes).toEqual({ hours: { from: 8, to: 6 } });
    expect([entries[0].actor, entries[0].changes.hours]).toEqual(["user3", 6]);
  });

  it("records which time an invoice billed", async () => {
    await t.api.approvedWeek(s, "2026-03-09", "2026-03-10");
    const invoice = await t.api.invoice(s.projectId);
    expect((await audit("entityType=BilledEntry")).map((e) => e.changes.entryId).sort()).toEqual(invoice.entryIds);
    ok(await t.client.post(`/api/invoices/${invoice.id}/discard`, { reason: "Wrong period" }));
    expect(await audit("entityType=BilledEntry&action=deleted")).toHaveLength(2);
  });

  it("filters by actor and time, and checks its filters", async () => {
    t.clock.set(new Date("2026-03-20T09:00:00Z"));
    await t.api.as("user8").customer();
    expect(await audit("actor=USER8")).toHaveLength(1);
    expect((await audit("from=2026-03-19")).map((e) => e.actor)).toEqual(["user8"]);
    expect(await audit("to=2026-03-19")).toHaveLength(5);
    expect(fieldErrors(problem(await t.client.get("/api/audit?from=2026-03-20&to=2026-03-10"), 400), "to")).toEqual(["Must be on or after from."]);
  });

  it("calls a request without an actor anonymous", async () => {
    const response = await t.app.server.inject({ method: "POST", url: "/api/clients", payload: { code: "CL-X", name: "Client X" } });
    expect(response.statusCode).toBe(201);
    expect((await audit("entityType=Client&actor=anonymous")).map((e) => e.summary)).toEqual(["Client created"]);
  });
});
