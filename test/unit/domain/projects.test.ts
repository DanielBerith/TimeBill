import { describe, expect, it } from "vitest";
import { InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { budgetUsage, crossedThresholds } from "../../../src/domain/projects/budget.js";
import { brokenRule, Now, project } from "../support/test-data.js";

describe("the budget used", () => {
  const hours = (approved: number, submitted = 0) => ({ approved, submitted, draft: 0, billable: approved });

  it("counts approved hours, and shows where the submitted ones lead", () => {
    expect(budgetUsage(120, 80, { approved: 60, submitted: 30, draft: 12, billable: 40 })).toEqual({
      budgetHours: 120,
      approved: 60,
      submitted: 30,
      draft: 12,
      billable: 40,
      usedPercent: 50,
      remaining: 60,
      projectedPercent: 75,
      level: "Within",
    });
  });

  it.each([
    [79.75, "Within"],
    [80, "NearLimit"],
    [100, "NearLimit"],
    [100.25, "Over"],
  ])("with %d of 100 hours is %s", (approved, level) => {
    expect(budgetUsage(100, 80, hours(approved, 50)).level).toBe(level);
  });

  it("can go below zero hours remaining", () => {
    expect(budgetUsage(40, 80, hours(45))).toMatchObject({ remaining: -5, usedPercent: 112.5 });
  });
});

describe("budget thresholds", () => {
  it.each([
    ["none below them", 0, 79.75, []],
    ["the first when it is reached exactly", 70, 80, [80]],
    ["both when one step passes them", 70, 120, [80, 100]],
    ["none that were reached before", 80, 99, []],
    ["the second later on", 99, 100, [100]],
  ])("report %s", (_case, before, after, expected) => {
    expect(crossedThresholds(100, [80, 100], before, after)).toEqual(expected);
  });

  it("are reported once when both are the same", () => {
    expect(crossedThresholds(100, [100, 100], 90, 110)).toEqual([100]);
  });

  it("raise an event each", () => {
    const website = project({ budgetHours: 50, alertPercent: 50 });
    website.recordUsage(20, 60, Now);
    expect(website.dequeueEvents()).toMatchObject([
      { type: "BudgetThresholdReached", projectCode: "P-1", thresholdPercent: 50, usedHours: 60, budgetHours: 50 },
      { type: "BudgetThresholdReached", thresholdPercent: 100 },
    ]);
  });
});

describe("a project", () => {
  it("can be closed and reopened, but not twice in a row", () => {
    const website = project();
    website.close(Now);
    expect(website.state).toMatchObject({ status: "Closed", closedAt: Now });
    expect(() => website.close(Now)).toThrow(InvalidStatusTransitionError);
    website.reopen();
    expect(website.state).toMatchObject({ status: "Active", closedAt: null });
    expect(() => website.reopen()).toThrow(InvalidStatusTransitionError);
  });

  it.each([{ budgetHours: 0 }, { budgetHours: 100_001 }, { alertPercent: 0 }, { alertPercent: 101 }])("cannot have %o", (overrides) => {
    expect(brokenRule(() => project(overrides))).toBe("out_of_range");
  });
});
