import { buildApp, type App } from "../../../src/api/app.js";
import { applyMigrations, openDatabase } from "../../../src/infrastructure/persistence/database.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { created, EventRecorder, ok, TestClient, uniqueCode, type ApiResponse } from "./client.js";

/** Wednesday 18 March 2026, 09:00 UTC. */
export const StartTime = new Date("2026-03-18T09:00:00Z");
export const EventTypes = ["TimesheetSubmitted", "TimesheetApproved", "BudgetThresholdReached", "InvoiceGenerated"] as const;

export interface TestApp {
  app: App;
  clock: ManualClock;
  client: TestClient;
  api: BillingApi;
  events: EventRecorder;
  close(): Promise<void>;
}

/** The API on an in-memory database of its own, with a clock that moves only when told to. */
export async function startApp(options: { seed?: boolean; now?: string } = {}): Promise<TestApp> {
  const database = openDatabase(":memory:");
  applyMigrations(database);
  const clock = new ManualClock(options.now ? new Date(options.now) : StartTime);
  const app = buildApp({ database, clock });
  if (options.seed) {
    await seedSampleData(app.servicesAt, clock);
  }
  const events = new EventRecorder();
  for (const type of EventTypes) {
    app.events.register(type, events.handle);
  }
  await app.server.ready();
  const client = new TestClient(app.server);
  return { app, clock, client, api: new BillingApi(client), events, close: () => app.server.close() };
}

export interface Setup {
  clientId: number;
  roleId: number;
  memberId: number;
  projectId: number;
}

/** Shortcuts for setting up projects, logging time and billing it over HTTP. */
export class BillingApi {
  readonly client: TestClient;

  constructor(client: TestClient) {
    this.client = client;
  }

  as(actor: string): BillingApi {
    return new BillingApi(this.client.as(actor));
  }

  async customer(overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.client.post("/api/clients", { code: uniqueCode("CL-"), name: "Client A", ...overrides }));
  }

  postRate(roleId: number, hourlyRate: number, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post(`/api/roles/${roleId}/rates`, { hourlyRate, effectiveFrom: "2026-01-01", ...overrides });
  }

  /** A role at 800 an hour from 1 January 2026, unless another rate or null is given. */
  async role(hourlyRate: number | null = 800, overrides: Record<string, unknown> = {}): Promise<any> {
    const role = created(await this.client.post("/api/roles", { code: uniqueCode("R-"), name: "Developer", ...overrides }));
    return hourlyRate === null ? role : created(await this.postRate(role.id, hourlyRate));
  }

  postMember(roleId: number, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post("/api/members", {
      code: uniqueCode("M-"),
      name: "Employee 001",
      email: "employee001@example.com",
      roleId,
      dailyLimit: 8,
      ...overrides,
    });
  }

  async member(roleId: number, overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.postMember(roleId, overrides));
  }

  postProject(clientId: number, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post("/api/projects", { code: uniqueCode("P-"), name: "Website", clientId, budgetHours: 100, ...overrides });
  }

  async project(clientId: number, overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.postProject(clientId, overrides));
  }

  /** One client with a project of 100 hours, and a developer at 800 an hour with a limit of 8 hours a day. */
  async setup(projectOverrides: Record<string, unknown> = {}): Promise<Setup> {
    const clientId = (await this.customer()).id;
    const roleId = (await this.role()).id;
    const memberId = (await this.member(roleId)).id;
    return { clientId, roleId, memberId, projectId: (await this.project(clientId, projectOverrides)).id };
  }

  postEntry(setup: Pick<Setup, "memberId" | "projectId">, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    const { memberId, projectId } = setup;
    return this.client.post("/api/time-entries", { memberId, projectId, date: "2026-03-16", hours: 8, ...overrides });
  }

  async log(setup: Pick<Setup, "memberId" | "projectId">, overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.postEntry(setup, overrides));
  }

  step(timesheetId: number, action: string, body?: unknown): Promise<ApiResponse> {
    return this.client.post(`/api/timesheets/${timesheetId}/${action}`, body);
  }

  async approve(timesheetId: number): Promise<any> {
    ok(await this.step(timesheetId, "submit"));
    return ok(await this.step(timesheetId, "approve"));
  }

  /** Logs eight hours on each date, all in one week, and gets the week approved. */
  async approvedWeek(setup: Setup, ...dates: string[]): Promise<any> {
    let timesheetId = 0;
    for (const date of dates) {
      timesheetId = (await this.log(setup, { date })).timesheetId;
    }
    return this.approve(timesheetId);
  }

  postInvoice(projectId: number, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post("/api/invoices", { projectId, from: "2026-03-01", to: "2026-03-31", ...overrides });
  }

  async invoice(projectId: number, overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.postInvoice(projectId, overrides));
  }
}
