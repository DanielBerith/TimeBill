import { expect } from "vitest";
import { BusinessRuleError } from "../../../src/domain/common/errors.js";
import type { BillableEntry } from "../../../src/domain/invoices/billing.js";
import { Member, type MemberDetails } from "../../../src/domain/members/member.js";
import { Project, type ProjectDetails } from "../../../src/domain/projects/project.js";
import type { RateTerms } from "../../../src/domain/roles/rate-card.js";
import { Role } from "../../../src/domain/roles/role.js";
import { Timesheet, type EntryDetails } from "../../../src/domain/timesheets/timesheet.js";

/** Wednesday 18 March 2026, 09:00 UTC. */
export const Now = new Date("2026-03-18T09:00:00Z");
export const Monday = "2026-03-16";

export function rate(hourlyRate: number, effectiveFrom = "2026-01-01", overrides: Partial<RateTerms> = {}): RateTerms {
  return { clientId: null, hourlyRate, effectiveFrom, effectiveTo: null, ...overrides };
}

export function role(code = "DEV", rates: readonly RateTerms[] = [rate(800)], id = 1): Role {
  const created = Role.create(code, "Developer", Now);
  created.assignId(id);
  for (const terms of rates) {
    created.addRate(terms, "user1", Now);
  }
  return created;
}

export function member(overrides: Partial<MemberDetails> = {}): Member {
  const created = Member.create("M-001", { name: "Employee 001", email: "employee001@example.com", roleId: 1, dailyLimit: 8, ...overrides }, Now);
  created.assignId(1);
  return created;
}

export function project(overrides: Partial<ProjectDetails> = {}, id = 1): Project {
  const created = Project.create(`P-${id}`, 1, { name: "Website", budgetHours: 100, alertPercent: 80, ...overrides }, Now);
  created.assignId(id);
  return created;
}

export function work(overrides: Partial<EntryDetails> = {}): EntryDetails {
  return { date: Monday, hours: 4, billable: true, note: null, ...overrides };
}

/** The week of Monday 16 March with four billable hours on the Monday. */
export function timesheet(): Timesheet {
  const sheet = Timesheet.start(1, Monday, Now);
  sheet.assignId(1);
  sheet.log(work(), member(), project(), Now).assignId(1);
  return sheet;
}

let entryId = 0;

export function billable(hours: number, date: string = Monday, roleId = 1): BillableEntry {
  entryId += 1;
  return { entryId, projectId: 1, date, roleId, hours };
}

/** Runs <act> and returns the code of the rule it broke. */
export function brokenRule(act: () => unknown): string {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(BusinessRuleError);
    return (error as BusinessRuleError).code;
  }
  throw new Error("No rule was broken.");
}
