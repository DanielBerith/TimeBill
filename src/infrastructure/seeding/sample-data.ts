import type { Clock } from "../../application/common/ports.js";
import type { Services } from "../../application/services.js";
import { addDays, atTime, dateOf, type DateOnly } from "../../domain/common/dates.js";
import { weekStartOf } from "../../domain/common/weeks.js";
import { ManualClock } from "../time/clocks.js";

const manager = "user1";
const finance = "user2";

/** Replays the last five weeks, so the sample records pass the same rules as real ones. */
export async function seedSampleData(servicesAt: (clock: Clock) => Services, clock: Clock): Promise<boolean> {
  if (servicesAt(clock).clients.list({}).totalCount > 0) {
    return false;
  }
  const today = dateOf(clock.now());
  const monday = (weeksAgo: number): DateOnly => addDays(weekStartOf(today), -7 * weeksAgo);
  const past = new ManualClock(atTime(monday(4), 7));
  const { clients, roles, members, projects, timesheets, invoices } = servicesAt(past);

  const client = async (code: string, name: string) => (await clients.create(manager, { code, name })).id;
  const clientA = await client("CL-A", "Client A");
  const clientB = await client("CL-B", "Client B");
  const clientC = await client("CL-C", "Client C");
  await clients.setActive(manager, clientC, false);

  const role = async (code: string, name: string, hourlyRate: number) => {
    const { id } = await roles.create(finance, { code, name });
    await roles.addRate(finance, id, { hourlyRate, effectiveFrom: monday(60) });
    return id;
  };
  const developer = await role("DEV", "Developer", 850);
  const consultant = await role("CON", "Senior consultant", 1_250);
  const projectManager = await role("PM", "Project manager", 1_100);
  await roles.addRate(finance, developer, { hourlyRate: 900, effectiveFrom: monday(2) });
  await roles.addRate(finance, consultant, { clientId: clientB, hourlyRate: 1_150, effectiveFrom: monday(10), effectiveTo: addDays(monday(2), -1) });
  await roles.addRate(finance, projectManager, { hourlyRate: 1_180, effectiveFrom: addDays(today, 30) });

  const member = async (code: string, roleId: number, dailyLimit = 10) => {
    const number = code.slice(-3);
    const request = { code, name: `Employee ${number}`, email: `employee${number}@example.com`, roleId, dailyLimit };
    return (await members.create(manager, request)).id;
  };
  const first = await member("M-001", developer);
  const second = await member("M-002", consultant);
  const third = await member("M-003", projectManager, 8);
  const fourth = await member("M-004", developer, 6);
  const fifth = await member("M-005", developer);

  const project = async (code: string, name: string, clientId: number, budgetHours: number) =>
    (await projects.create(manager, { code, name, clientId, budgetHours })).id;
  const website = await project("WEB", "Website rebuild", clientA, 160);
  const audit = await project("AUDIT", "Process audit", clientB, 40);
  const support = await project("SUP", "Support hours", clientA, 200);
  const rollout = await project("ROLL", "Rollout plan", clientB, 20);

  /** Logs the same hours from Monday on and returns the timesheet. */
  const week = async (memberId: number, start: DateOnly, projectId: number, hours: readonly number[], billable = true) => {
    let timesheetId = 0;
    for (const [day, amount] of hours.entries()) {
      const date = addDays(start, day);
      past.set(atTime(date, 17));
      timesheetId = (await timesheets.log(`member${memberId}`, { memberId, projectId, date, hours: amount, billable })).timesheetId;
    }
    return timesheetId;
  };
  const submit = async (timesheetId: number) => (await timesheets.submit("member", timesheetId)).id;

  for (const weeksAgo of [4, 3]) {
    const start = monday(weeksAgo);
    const sheets = [
      await week(first, start, website, [8, 8, 7.5, 8, 6]),
      await week(second, start, audit, [6, 6, 6]),
      await week(third, start, website, [2, 2, 2, 2, 2], false),
    ];
    for (const sheet of sheets) {
      await timesheets.approve(manager, await submit(sheet));
    }
  }
  past.set(atTime(addDays(monday(3), 5), 9));
  const billed = await invoices.generate(finance, { projectId: website, from: monday(4), to: addDays(monday(3), 6) });
  await invoices.issue(finance, billed.id);

  const late = await week(second, monday(2), audit, [5, 4]);
  await timesheets.approve(manager, await submit(late));
  const wrong = await week(fourth, monday(2), support, [6, 6, 4]);
  await timesheets.reject(manager, await submit(wrong), { reason: "Wednesday was spent on the website." });
  await timesheets.approve(manager, await submit(await week(first, monday(2), website, [8, 8, 8, 8, 8])));
  await projects.close(manager, rollout);
  const draft = await invoices.generate(finance, { projectId: audit, from: monday(4), to: addDays(monday(4), 6) });
  await invoices.discard(finance, draft.id, { reason: "Bill the whole audit at once" });
  await invoices.generate(finance, { projectId: audit, from: monday(4), to: addDays(monday(2), 6) });
  await members.setActive(manager, fifth, false);

  await submit(await week(first, monday(1), website, [8, 8, 8]));
  await submit(await week(third, monday(1), support, [1, 1.5, 0.75]));
  const now = servicesAt(clock).timesheets;
  await now.log("member1", { memberId: first, projectId: support, date: today, hours: 3.5, note: "Printer queue" });
  return true;
}
