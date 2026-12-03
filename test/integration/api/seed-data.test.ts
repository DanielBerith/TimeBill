import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { created, ok } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the sample data", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp({ seed: true });
  });

  afterEach(async () => {
    await t.close();
  });

  const items = async (url: string): Promise<any[]> => (await t.client.getOk(url)).items;

  it("has a timesheet in every status", async () => {
    const statuses = (await items("/api/timesheets")).map((s) => s.status);
    expect(new Set(statuses)).toEqual(new Set(["Draft", "Submitted", "Approved", "Rejected"]));
  });

  it("has an invoice in every status", async () => {
    expect((await items("/api/invoices")).map((i) => [i.projectCode, i.status])).toEqual([
      ["AUDIT", "Draft"],
      ["AUDIT", "Discarded"],
      ["WEB", "Issued"],
    ]);
  });

  it("has a project at every budget level and a closed one", async () => {
    expect((await items("/api/projects")).map((p) => [p.code, p.status, p.budget.level])).toEqual([
      ["AUDIT", "Active", "Over"],
      ["ROLL", "Closed", "Within"],
      ["SUP", "Active", "Within"],
      ["WEB", "Active", "NearLimit"],
    ]);
  });

  it("bills a client at its own rate until that ends", async () => {
    const [draft] = await items("/api/invoices?status=Draft");
    const { lines } = await t.client.getOk(`/api/invoices/${draft.id}`);
    expect(lines.map((l: any) => [l.hourlyRate, l.hours])).toEqual([
      [1_150, 36],
      [1_250, 9],
    ]);
  });

  it("has work that is approved but not billed yet", async () => {
    const { projects } = await t.client.getOk("/api/unbilled");
    expect(projects).toMatchObject([{ projectCode: "WEB", hours: 40, amount: 36_000 }]);
    const { projectId, oldestEntry: from } = projects[0];
    created(await t.client.post("/api/invoices", { projectId, from, to: "2026-03-18" }));
  });

  it("is added only once", async () => {
    expect(await seedSampleData(t.app.servicesAt, t.clock)).toBe(false);
    expect(ok(await t.client.get("/api/clients")).totalCount).toBe(3);
  });
});

describe("the sample data on other days", () => {
  it.each(["2026-03-16T00:00:00Z", "2026-03-22T23:30:00Z", "2028-02-29T12:00:00Z", "2026-01-01T06:00:00Z"])("loads on %s", async (now) => {
    const t = await startApp({ seed: true, now });
    expect((await t.client.getOk("/api/timesheets")).totalCount).toBe(12);
    expect((await t.client.getOk("/api/invoices")).totalCount).toBe(3);
    await t.close();
  });
});
