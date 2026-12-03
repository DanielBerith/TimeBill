import { round } from "../common/numbers.js";

export const BudgetLevels = ["Within", "NearLimit", "Over"] as const;
export type BudgetLevel = (typeof BudgetLevels)[number];

/** Hours logged on a project, by how far they have come. */
export interface ProjectHours {
  approved: number;
  submitted: number;
  draft: number;
  billable: number;
}

export interface BudgetUsage extends ProjectHours {
  budgetHours: number;
  usedPercent: number;
  remaining: number;
  /** Where the budget would stand if everything submitted were approved. */
  projectedPercent: number;
  level: BudgetLevel;
}

export function percentOf(hours: number, budgetHours: number): number {
  return round((hours / budgetHours) * 100, 1);
}

/** Only approved hours use the budget. */
export function budgetUsage(budgetHours: number, alertPercent: number, hours: ProjectHours): BudgetUsage {
  const { approved, submitted } = hours;
  return {
    budgetHours,
    ...hours,
    usedPercent: percentOf(approved, budgetHours),
    remaining: round(budgetHours - approved),
    projectedPercent: percentOf(approved + submitted, budgetHours),
    level: levelOf(approved, budgetHours, alertPercent),
  };
}

function levelOf(used: number, budgetHours: number, alertPercent: number): BudgetLevel {
  if (used > budgetHours) {
    return "Over";
  }
  return used * 100 >= budgetHours * alertPercent ? "NearLimit" : "Within";
}

export function crossedThresholds(budgetHours: number, thresholds: readonly number[], before: number, after: number): number[] {
  return [...new Set(thresholds)]
    .sort((a, b) => a - b)
    .filter((percent) => before * 100 < budgetHours * percent && after * 100 >= budgetHours * percent);
}
