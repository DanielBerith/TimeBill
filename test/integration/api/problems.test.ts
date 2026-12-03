import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("problem responses", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each([
    "/api/clients/99999",
    "/api/roles/99999",
    "/api/roles/99999/rate?clientId=1",
    "/api/members/99999",
    "/api/projects/99999",
    "/api/projects/99999/invoice-preview?from=2026-03-01&to=2026-03-31",
    "/api/time-entries/99999",
    "/api/timesheets/99999",
    "/api/invoices/99999",
    "/api/projects/abc",
  ])("say %s was not found", async (url) => {
    expect(problem(await t.client.get(url), 404).detail).toMatch(/was not found\.$/);
  });

  it("say no endpoint answers an unknown route", async () => {
    expect(problem(await t.client.get("/api/nothing-here"), 404).detail).toBe("No endpoint answers GET /api/nothing-here.");
  });

  it.each([
    ["/api/clients", '{"code":'],
    ["/api/invoices", "[1,2]"],
  ])("call an unreadable body sent to %s a bad request", async (url, payload) => {
    problem(await t.client.raw("POST", url, payload), 400);
  });

  it("refuse a body that is not JSON", async () => {
    problem(await t.client.raw("POST", "/api/clients", "code=CL-A", "application/x-www-form-urlencoded"), 415);
  });

  it.each([
    ["/api/clients?isActive=maybe", "isActive"],
    ["/api/members?roleId=0", "roleId"],
    ["/api/projects?status=Paused", "status"],
    ["/api/time-entries?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/timesheets?weekFrom=2026-03-09&weekTo=2026-03-02", "weekTo"],
    ["/api/timesheets/missing?week=12", "week"],
    ["/api/invoices?pageSize=101", "pageSize"],
    ["/api/invoices?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/projects/1/invoice-preview?from=2026-03-01", "to"],
    ["/api/roles/1/rate", "clientId"],
    ["/api/unbilled?to=tomorrow", "to"],
    ["/api/audit?action=Moved", "action"],
  ])("name the field of a wrong filter in %s", async (url, field) => {
    expect(fieldErrors(problem(await t.client.get(url), 400), field)).not.toEqual([]);
  });

  it("give a code and a message for a broken rule", async () => {
    const s = await t.api.setup();
    expect(problem(await t.api.postInvoice(s.projectId), 422)).toMatchObject({
      status: 422,
      title: "A business rule was broken.",
      code: "nothing_to_bill",
    });
  });
});
