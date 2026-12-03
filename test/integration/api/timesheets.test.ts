import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, ok, problem } from "../support/client.js";
import { startApp, type Setup, type TestApp } from "../support/harness.js";

describe("time and timesheets", () => {
  let t: TestApp;
  let s: Setup;

  beforeEach(async () => {
    t = await startApp();
    s = await t.api.setup({ budgetHours: 20 });
  });

  afterEach(async () => {
    await t.close();
  });

  const total = async (url: string) => (await t.client.getOk(url)).totalCount;

  it("collect a week's time on one timesheet", async () => {
    const response = await t.api.postEntry(s, { hours: 5.5, note: " Planning " });
    const first = created(response);
    expect(response.location).toBe(`/api/time-entries/${first.id}`);
    expect(first).toMatchObject({ hours: 5.5, billable: true, note: "Planning", status: "Draft", invoiceId: null });
    const second = await t.api.log(s, { date: "2026-03-17", hours: 2, billable: false });
    const earlier = await t.api.log(s, { date: "2026-03-15" });
    expect(second.timesheetId).toBe(first.timesheetId);
    expect(earlier.timesheetId).not.toBe(first.timesheetId);
    const sheet = await t.client.getOk(`/api/timesheets/${first.timesheetId}`);
    expect(sheet).toMatchObject({ weekStart: "2026-03-16", hours: 7.5, billableHours: 5.5 });
    expect(sheet.days.map((d: any) => d.hours)).toEqual([5.5, 2, 0, 0, 0, 0, 0]);
    expect(sheet.entries.map((e: any) => e.id)).toEqual([first.id, second.id]);
  });

  it("hold to the daily limit across projects", async () => {
    const other = await t.api.project(s.clientId);
    await t.api.log(s, { hours: 6 });
    const response = await t.api.postEntry({ memberId: s.memberId, projectId: other.id }, { hours: 2.25 });
    expect(problem(response, 422)).toMatchObject({ code: "daily_limit_exceeded" });
    expect(response.body.detail).toMatch(/would have 8.25 hours on 2026-03-16; the daily limit is 8\.$/);
    await t.api.log({ memberId: s.memberId, projectId: other.id }, { hours: 2 });
  });

  it("let an entry be changed and removed until it is submitted", async () => {
    const entry = await t.api.log(s);
    const other = await t.api.project(s.clientId, { code: "OTHER" });
    const change = { projectId: other.id, date: "2026-03-17", hours: 3 };
    expect(ok(await t.client.put(`/api/time-entries/${entry.id}`, change))).toMatchObject({ projectCode: "OTHER", date: "2026-03-17", hours: 3 });
    ok(await t.api.step(entry.timesheetId, "submit"));
    expect(problem(await t.client.put(`/api/time-entries/${entry.id}`, change), 422).code).toBe("timesheet_submitted");
    ok(await t.api.step(entry.timesheetId, "withdraw"));
    expect((await t.client.delete(`/api/time-entries/${entry.id}`)).status).toBe(204);
    problem(await t.client.get(`/api/time-entries/${entry.id}`), 404);
    expect(problem(await t.api.step(entry.timesheetId, "submit"), 422).code).toBe("timesheet_empty");
  });

  it("are approved once, which locks them for good", async () => {
    const sheet = await t.api.approvedWeek(s, "2026-03-16");
    expect(sheet).toMatchObject({ status: "Approved", decidedBy: "user1", allowedTransitions: [] });
    const [entry] = sheet.entries;
    expect(entry.status).toBe("Approved");
    expect(problem(await t.api.postEntry(s, { date: "2026-03-17" }), 422).code).toBe("timesheet_approved");
    expect(problem(await t.client.delete(`/api/time-entries/${entry.id}`), 422).code).toBe("timesheet_approved");
    problem(await t.api.step(sheet.id, "approve"), 409);
    problem(await t.api.step(sheet.id, "withdraw"), 409);
  });

  it("go back to the member with a reason", async () => {
    const entry = await t.api.log(s);
    ok(await t.api.step(entry.timesheetId, "submit"));
    expect(problem(await t.api.step(entry.timesheetId, "reject", {}), 400).errors).toEqual({ reason: ["Required."] });
    const rejected = ok(await t.api.as("user2").step(entry.timesheetId, "reject", { reason: "Wrong project" }));
    expect(rejected).toMatchObject({ status: "Rejected", decidedBy: "user2", rejectionReason: "Wrong project" });
    ok(await t.client.delete(`/api/time-entries/${entry.id}`), 204);
    await t.api.log(s, { hours: 4 });
    expect(await t.api.approve(entry.timesheetId)).toMatchObject({ status: "Approved", hours: 4, rejectionReason: null });
  });

  it("raise events as they are submitted and approved", async () => {
    const sheet = await t.api.approvedWeek(s, "2026-03-16");
    const about = { timesheetId: sheet.id, memberId: s.memberId, weekStart: "2026-03-16", hours: 8 };
    expect(t.events.received("TimesheetSubmitted")).toMatchObject([about]);
    expect(t.events.received("TimesheetApproved")).toMatchObject([{ ...about, billableHours: 8, approvedBy: "user1" }]);
  });

  it("use the project's budget once approved, and report each threshold once", async () => {
    const budget = async () => (await t.client.getOk(`/api/projects/${s.projectId}`)).budget;
    const thresholds = () => t.events.received("BudgetThresholdReached").map((e: any) => [e.thresholdPercent, e.usedHours]);
    const entry = await t.api.log(s, { date: "2026-03-02" });
    expect(await budget()).toMatchObject({ approved: 0, draft: 8, usedPercent: 0 });
    ok(await t.api.step(entry.timesheetId, "submit"));
    expect(await budget()).toMatchObject({ approved: 0, submitted: 8, projectedPercent: 40 });
    ok(await t.api.step(entry.timesheetId, "approve"));
    expect(await budget()).toMatchObject({ approved: 8, submitted: 0, usedPercent: 40 });
    expect(thresholds()).toEqual([]);
    await t.api.approvedWeek(s, "2026-03-09");
    expect(thresholds()).toEqual([[80, 16]]);
    await t.api.approvedWeek(s, "2026-03-16", "2026-03-17");
    expect(thresholds()).toEqual([
      [80, 16],
      [100, 32],
    ]);
    expect(await budget()).toMatchObject({ remaining: -12, level: "Over" });
  });

  it("need an active member, an open project and a past date", async () => {
    expect(problem(await t.api.postEntry(s, { date: "2026-03-19" }), 422).code).toBe("date_in_future");
    expect(problem(await t.api.postEntry(s, { hours: 1.1 }), 422).code).toBe("invalid_hours");
    expect(problem(await t.api.postEntry(s, { hours: 0 }), 400).errors).toEqual({ hours: ["Must be greater than 0."] });
    problem(await t.api.postEntry({ ...s, projectId: 99 }), 404);
    ok(await t.client.post(`/api/projects/${s.projectId}/close`));
    expect(problem(await t.api.postEntry(s), 422).code).toBe("project_closed");
    ok(await t.client.post(`/api/members/${s.memberId}/deactivate`));
    expect(problem(await t.api.postEntry(s), 422).code).toBe("member_inactive");
    expect(await total("/api/timesheets")).toBe(0);
  });

  it("show who still has to submit a week", async () => {
    const second = await t.api.member(s.roleId, { code: "M-002", name: "Employee 002" });
    const gone = await t.api.member(s.roleId);
    ok(await t.client.post(`/api/members/${gone.id}/deactivate`));
    const entry = await t.api.log(s);
    const missing = async (query = "") => (await t.client.getOk(`/api/timesheets/missing${query}`)).members.map((m: any) => m.id).sort();
    expect(await missing()).toEqual([s.memberId, second.id]);
    ok(await t.api.step(entry.timesheetId, "submit"));
    expect(await missing()).toEqual([second.id]);
    expect(await missing("?week=2026-03-11")).toEqual([s.memberId, second.id]);
    ok(await t.api.step(entry.timesheetId, "reject", { reason: "Wrong project" }));
    expect(await missing()).toEqual([s.memberId, second.id]);
  });

  it("are filtered and paged", async () => {
    await t.api.approvedWeek(s, "2026-03-02", "2026-03-03");
    await t.api.log(s, { hours: 1, billable: false });
    await t.api.log(s, { hours: 1 });
    expect(await total("/api/time-entries")).toBe(4);
    expect(await total("/api/time-entries?status=Approved")).toBe(2);
    expect(await total("/api/time-entries?billable=false")).toBe(1);
    expect(await total("/api/time-entries?from=2026-03-03&to=2026-03-16")).toBe(3);
    expect(await total(`/api/time-entries?projectId=${s.projectId}&memberId=${s.memberId}&invoiced=true`)).toBe(0);
    const page = await t.client.getOk("/api/time-entries?page=2&pageSize=3");
    expect(page.items.map((e: any) => e.date)).toEqual(["2026-03-02"]);
    expect(await total("/api/timesheets?status=Draft")).toBe(1);
    expect(await total(`/api/timesheets?memberId=${s.memberId}&weekTo=2026-03-08`)).toBe(1);
    expect(await total("/api/timesheets?weekFrom=2026-03-17")).toBe(0);
  });
});
