import type { InvoiceGenerated } from "../domain/invoices/invoice.js";
import type { BudgetThresholdReached } from "../domain/projects/project.js";
import type { TimesheetApproved, TimesheetSubmitted } from "../domain/timesheets/timesheet.js";
import { applyMigrations, openDatabase } from "../infrastructure/persistence/database.js";
import { seedSampleData } from "../infrastructure/seeding/sample-data.js";
import { SystemClock } from "../infrastructure/time/clocks.js";
import { buildApp } from "./app.js";
import { readBoolean, readInteger, readText } from "./settings.js";

const env = process.env;
const port = readInteger(env, "PORT", 5091, 1, 65535);
const host = readText(env, "HOST", "127.0.0.1");
const databasePath = readText(env, "DATABASE_PATH", "timebill.db");
const seed = readBoolean(env, "SEED_SAMPLE_DATA", true);
const level = readText(env, "LOG_LEVEL", "info");

const database = openDatabase(databasePath);
applyMigrations(database);
const clock = new SystemClock();
const { server, events, servicesAt } = buildApp({ database, clock, logger: { level } });

if (seed) {
  const seeded = await seedSampleData(servicesAt, clock);
  server.log.info(seeded ? "Sample data added." : "Sample data already present.");
}

events.register<TimesheetSubmitted>("TimesheetSubmitted", (e) => server.log.info(`Timesheet ${e.timesheetId} submitted with ${e.hours} hours.`));
events.register<TimesheetApproved>("TimesheetApproved", (e) => server.log.info(`Timesheet ${e.timesheetId} approved by ${e.approvedBy}.`));
events.register<BudgetThresholdReached>("BudgetThresholdReached", (e) =>
  server.log.info(`Project ${e.projectCode} has used ${e.usedHours} of ${e.budgetHours} hours and passed ${e.thresholdPercent}%.`),
);
events.register<InvoiceGenerated>("InvoiceGenerated", (e) => server.log.info(`Draft invoice for ${e.projectCode}: ${e.amount}.`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ port, host });
