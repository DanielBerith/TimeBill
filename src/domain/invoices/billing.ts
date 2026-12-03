import type { DateOnly } from "../common/dates.js";
import { round, sumBy } from "../common/numbers.js";
import type { Role } from "../roles/role.js";

/** Approved, billable time that is on no invoice yet. */
export interface BillableEntry {
  entryId: number;
  projectId: number;
  date: DateOnly;
  roleId: number;
  hours: number;
}

export interface BillLine {
  roleId: number;
  roleCode: string;
  hourlyRate: number;
  hours: number;
  amount: number;
}

export interface MissingRate {
  roleCode: string;
  from: DateOnly;
  to: DateOnly;
  hours: number;
}

export interface Bill {
  lines: BillLine[];
  hours: number;
  amount: number;
  missingRates: MissingRate[];
}

/** One line per role and rate, so a rate that changed within the period gives two lines. */
export function priceEntries(entries: readonly BillableEntry[], clientId: number, roles: ReadonlyMap<number, Role>): Bill {
  const priced = entries.map((entry) => ({ ...entry, rate: roles.get(entry.roleId)?.rateOn(clientId, entry.date)?.hourlyRate }));
  const lines: BillLine[] = [];
  const missingRates: MissingRate[] = [];
  for (const [roleId, ofRole] of Map.groupBy(priced, (e) => e.roleId)) {
    const roleCode = roles.get(roleId)?.code ?? "";
    for (const [hourlyRate, group] of Map.groupBy(ofRole, (e) => e.rate)) {
      const hours = sumBy(group, (e) => e.hours);
      if (hourlyRate === undefined) {
        const dates = group.map((e) => e.date).sort();
        missingRates.push({ roleCode, from: dates[0] ?? "", to: dates[dates.length - 1] ?? "", hours });
      } else {
        lines.push({ roleId, roleCode, hourlyRate, hours, amount: round(hours * hourlyRate) });
      }
    }
  }
  lines.sort((a, b) => (a.roleCode === b.roleCode ? a.hourlyRate - b.hourlyRate : a.roleCode < b.roleCode ? -1 : 1));
  return { lines, hours: sumBy(lines, (l) => l.hours), amount: sumBy(lines, (l) => l.amount), missingRates };
}
