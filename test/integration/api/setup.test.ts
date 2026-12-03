import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

let t: TestApp;

beforeEach(async () => {
  t = await startApp();
});

afterEach(async () => {
  await t.close();
});

describe("clients", () => {
  it("are created, renamed and found", async () => {
    const response = await t.client.post("/api/clients", { code: "cl-a", name: "Client A" });
    const client = created(response);
    expect([response.location, client.code]).toEqual([`/api/clients/${client.id}`, "CL-A"]);
    expect(ok(await t.client.put(`/api/clients/${client.id}`, { name: "Client A Group" })).name).toBe("Client A Group");
    await t.api.customer({ name: "Client B" });
    expect((await t.client.getOk("/api/clients?search=group")).items.map((c: any) => c.id)).toEqual([client.id]);
    expect(problem(await t.client.post("/api/clients", { code: "CL-A", name: "Other" }), 409).detail).toBe("Client code CL-A is already in use.");
  });

  it("take no new projects while inactive", async () => {
    const client = await t.api.customer();
    ok(await t.client.post(`/api/clients/${client.id}/deactivate`));
    expect(problem(await t.api.postProject(client.id), 422).code).toBe("client_inactive");
    expect((await t.client.getOk("/api/clients?isActive=false")).totalCount).toBe(1);
    ok(await t.client.post(`/api/clients/${client.id}/activate`));
    await t.api.project(client.id);
  });
});

describe("rate cards", () => {
  it("give a client its own rate within its dates", async () => {
    const client = await t.api.customer();
    const other = await t.api.customer();
    const role = await t.api.role(800);
    created(await t.api.postRate(role.id, 700, { clientId: client.id, effectiveFrom: "2026-02-01", effectiveTo: "2026-03-31" }));
    const rateOn = (clientId: number, date: string) => t.client.getOk(`/api/roles/${role.id}/rate?clientId=${clientId}&date=${date}`);
    expect(await rateOn(client.id, "2026-03-31")).toMatchObject({ hourlyRate: 700, source: "Client", effectiveFrom: "2026-02-01" });
    expect(await rateOn(client.id, "2026-04-01")).toMatchObject({ hourlyRate: 800, source: "Standard" });
    expect(await rateOn(other.id, "2026-03-31")).toMatchObject({ hourlyRate: 800, source: "Standard" });
    expect(await rateOn(other.id, "2025-12-31")).toMatchObject({ hourlyRate: null, source: null, effectiveFrom: null });
    expect((await t.client.getOk(`/api/roles/${role.id}/rate?clientId=${client.id}`)).date).toBe("2026-03-18");
  });

  it("mark the rates that count today", async () => {
    const role = await t.api.role(800);
    await t.api.postRate(role.id, 900, { effectiveFrom: "2026-03-01" });
    const { rates } = created(await t.api.postRate(role.id, 1_000, { effectiveFrom: "2026-04-01" }));
    expect(rates.map((r: any) => [r.hourlyRate, r.isCurrent])).toEqual([
      [800, false],
      [900, true],
      [1_000, false],
    ]);
  });

  it("let go of a rate that has not started", async () => {
    const role = await t.api.role(800);
    const { rates } = created(await t.api.postRate(role.id, 1_000, { effectiveFrom: "2026-04-01" }));
    const [current, planned] = rates;
    expect(ok(await t.client.delete(`/api/roles/${role.id}/rates/${planned.id}`)).rates).toHaveLength(1);
    expect(problem(await t.client.delete(`/api/roles/${role.id}/rates/${current.id}`), 422).code).toBe("rate_in_effect");
    problem(await t.client.delete(`/api/roles/${role.id}/rates/${planned.id}`), 404);
  });

  it("check what they are given", async () => {
    const role = await t.api.role();
    expect(problem(await t.api.postRate(role.id, 900), 422).detail).toBe(`${role.code} already has a standard rate from 2026-01-01.`);
    expect(fieldErrors(problem(await t.api.postRate(role.id, 900, { effectiveTo: "2025-12-31" }), 400), "effectiveTo")).toEqual([
      "Must be on or after effectiveFrom.",
    ]);
    problem(await t.api.postRate(role.id, 900, { clientId: 999, effectiveFrom: "2026-02-01" }), 404);
    expect(problem(await t.api.postRate(role.id, 0, { effectiveFrom: "soon" }), 400).errors).toEqual({
      hourlyRate: ["Must be greater than 0."],
      effectiveFrom: ["Must be a date in the form yyyy-mm-dd."],
    });
  });

  it("belong to roles that can be renamed and found", async () => {
    const role = await t.api.role(800, { code: "DEV" });
    expect(ok(await t.client.put(`/api/roles/${role.id}`, { name: "Engineer" })).name).toBe("Engineer");
    expect((await t.client.getOk("/api/roles?search=engin")).items.map((r: any) => r.code)).toEqual(["DEV"]);
    problem(await t.client.post("/api/roles", { code: "dev", name: "Developer" }), 409);
  });
});

describe("members", () => {
  it("have a role and a limit of ten hours a day unless told otherwise", async () => {
    const role = await t.api.role(800, { code: "DEV" });
    const member = await t.api.member(role.id, { code: "m-001", dailyLimit: undefined });
    expect(member).toMatchObject({ code: "M-001", roleCode: "DEV", dailyLimit: 10, isActive: true });
    problem(await t.api.postMember(role.id, { code: "M-001" }), 409);
    problem(await t.api.postMember(999), 404);
  });

  it("can change role", async () => {
    const member = await t.api.member((await t.api.role()).id);
    const manager = await t.api.role(1_100, { code: "PM" });
    const changed = ok(
      await t.client.put(`/api/members/${member.id}`, { name: "Employee 002", email: "employee002@example.com", roleId: manager.id, dailyLimit: 6 }),
    );
    expect(changed).toMatchObject({ name: "Employee 002", roleCode: "PM", dailyLimit: 6 });
    expect((await t.client.getOk(`/api/members?roleId=${manager.id}`)).totalCount).toBe(1);
    expect((await t.client.getOk("/api/members?search=employee002@")).totalCount).toBe(1);
  });

  it("report invalid fields", async () => {
    const body = problem(await t.api.postMember(0, { code: "M 1", email: "nobody", dailyLimit: 25 }), 400);
    expect(body.errors).toEqual({
      code: ["Can only contain letters, digits and dashes."],
      email: ["Must be a valid email address."],
      roleId: ["Must be a positive number."],
      dailyLimit: ["Must be between 1 and 24."],
    });
  });
});

describe("projects", () => {
  it("start with their whole budget left", async () => {
    const client = await t.api.customer({ code: "CL-A" });
    const project = await t.api.project(client.id, { code: "web", budgetHours: 80 });
    expect(project).toMatchObject({ code: "WEB", clientCode: "CL-A", alertPercent: 80, status: "Active", allowedTransitions: ["Closed"] });
    expect(project.budget).toMatchObject({ usedPercent: 0, remaining: 80, level: "Within" });
  });

  it("are filtered by client and status", async () => {
    const [a, b] = [await t.api.customer(), await t.api.customer()];
    const closed = await t.api.project(a.id);
    await t.api.project(a.id);
    await t.api.project(b.id);
    ok(await t.client.post(`/api/projects/${closed.id}/close`));
    const total = async (filter: string) => (await t.client.getOk(`/api/projects?${filter}`)).totalCount;
    expect([await total(`clientId=${a.id}`), await total("status=closed"), await total(`clientId=${b.id}&status=Closed`)]).toEqual([2, 1, 0]);
    expect(problem(await t.client.post(`/api/projects/${closed.id}/close`), 409).code).toBe("invalid_status_transition");
    expect(ok(await t.client.post(`/api/projects/${closed.id}/reopen`)).closedAt).toBeNull();
  });

  it("can get a larger budget", async () => {
    const s = await t.api.setup({ budgetHours: 8 });
    await t.api.approvedWeek(s, "2026-03-16");
    const project = ok(await t.client.put(`/api/projects/${s.projectId}`, { name: "Website", budgetHours: 32, alertPercent: 50 }));
    expect(project.budget).toMatchObject({ approved: 8, usedPercent: 25, level: "Within" });
  });
});
