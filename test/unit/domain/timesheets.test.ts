import { describe, expect, it } from "vitest";
import { InvalidStatusTransitionError, NotFoundError } from "../../../src/domain/common/errors.js";
import { daysOfWeek, weekStartOf } from "../../../src/domain/common/weeks.js";
import { Timesheet, type TimesheetStatus } from "../../../src/domain/timesheets/timesheet.js";
import { brokenRule, member, Monday, Now, project, timesheet, work } from "../support/test-data.js";

describe("weeks", () => {
  it.each([
    ["2026-03-16", "2026-03-16"],
    ["2026-03-18", "2026-03-16"],
    ["2026-03-22", "2026-03-16"],
    ["2026-03-23", "2026-03-23"],
    ["2026-01-01", "2025-12-29"],
    ["2028-02-29", "2028-02-28"],
  ])("put %s in the week of %s", (date, monday) => {
    expect(weekStartOf(date)).toBe(monday);
  });

  it("run from Monday to Sunday", () => {
    const days = daysOfWeek("2026-02-23");
    expect([days.length, days[0], days[6]]).toEqual([7, "2026-02-23", "2026-03-01"]);
  });
});

describe("logging time", () => {
  it("adds up hours per day, per project and billable", () => {
    const sheet = timesheet();
    sheet.log(work({ hours: 2.5, billable: false }), member(), project({}, 2), Now);
    sheet.log(work({ date: "2026-03-17", hours: 1.25 }), member(), project(), Now);
    expect([sheet.hours, sheet.billableHours]).toEqual([7.75, 5.25]);
    expect(sheet.hoursByDay.slice(0, 3)).toEqual([
      { date: "2026-03-16", hours: 6.5 },
      { date: "2026-03-17", hours: 1.25 },
      { date: "2026-03-18", hours: 0 },
    ]);
    expect([...sheet.hoursByProject]).toEqual([
      [1, 5.25],
      [2, 2.5],
    ]);
  });

  it("stops at the daily limit", () => {
    const sheet = timesheet();
    sheet.log(work({ hours: 4 }), member(), project(), Now);
    expect(brokenRule(() => sheet.log(work({ hours: 0.25 }), member(), project(), Now))).toBe("daily_limit_exceeded");
    sheet.log(work({ date: "2026-03-17", hours: 8 }), member(), project(), Now);
    expect(sheet.hours).toBe(16);
  });

  it("counts a changed entry only once towards the limit", () => {
    const sheet = timesheet();
    sheet.changeEntry(1, work({ hours: 8 }), member(), project(), Now);
    expect(sheet.hours).toBe(8);
    expect(brokenRule(() => sheet.changeEntry(1, work({ hours: 8.25 }), member(), project(), Now))).toBe("daily_limit_exceeded");
  });

  it("counts the other day when an entry moves there", () => {
    const sheet = timesheet();
    sheet.log(work({ date: "2026-03-17", hours: 6 }), member(), project(), Now);
    expect(brokenRule(() => sheet.changeEntry(1, work({ date: "2026-03-17" }), member(), project(), Now))).toBe("daily_limit_exceeded");
  });

  it.each([0, -1, 0.1, 1.3, 24.25, Number.NaN])("does not take %d hours", (hours) => {
    expect(brokenRule(() => timesheet().log(work({ hours }), member({ dailyLimit: 24 }), project(), Now))).toMatch(
      /invalid_hours|daily_limit_exceeded/,
    );
  });

  it("does not take time for tomorrow or for another week", () => {
    const sheet = timesheet();
    expect(brokenRule(() => sheet.log(work({ date: "2026-03-19" }), member(), project(), Now))).toBe("date_in_future");
    expect(brokenRule(() => sheet.log(work({ date: "2026-03-15" }), member(), project(), Now))).toBe("other_week");
  });

  it("needs an active member and an open project", () => {
    const inactive = member();
    inactive.setActive(false);
    expect(brokenRule(() => timesheet().log(work(), inactive, project(), Now))).toBe("member_inactive");
    const closed = project();
    closed.close(Now);
    expect(brokenRule(() => timesheet().log(work(), member(), closed, Now))).toBe("project_closed");
  });

  it("keeps the role the time was logged under", () => {
    const sheet = timesheet();
    const promoted = member({ roleId: 2 });
    sheet.changeEntry(1, work({ hours: 3 }), promoted, project(), Now);
    const added = sheet.log(work({ hours: 3 }), promoted, project(), Now);
    expect([sheet.entry(1).state.roleId, added.state.roleId]).toEqual([1, 2]);
  });
});

describe("a timesheet's status", () => {
  const steps: Record<TimesheetStatus, (sheet: Timesheet) => void> = {
    Draft: (sheet) => sheet.withdraw(),
    Submitted: (sheet) => sheet.submit("user2", Now),
    Approved: (sheet) => sheet.approve("user3", Now),
    Rejected: (sheet) => sheet.reject("Wrong project", "user3", Now),
  };
  const paths: Record<TimesheetStatus, TimesheetStatus[]> = {
    Draft: [],
    Submitted: ["Submitted"],
    Approved: ["Submitted", "Approved"],
    Rejected: ["Submitted", "Rejected"],
  };
  const at = (status: TimesheetStatus) => {
    const sheet = timesheet();
    paths[status].forEach((step) => steps[step](sheet));
    return sheet;
  };

  it.each<[TimesheetStatus, TimesheetStatus[]]>([
    ["Draft", ["Submitted"]],
    ["Submitted", ["Draft", "Approved", "Rejected"]],
    ["Approved", []],
    ["Rejected", ["Submitted"]],
  ])("can go from %s to %s only", (from, allowed) => {
    expect(at(from).allowedTransitions).toEqual(allowed);
    for (const to of Object.keys(steps) as TimesheetStatus[]) {
      const sheet = at(from);
      if (allowed.includes(to)) {
        steps[to](sheet);
        expect(sheet.status).toBe(to);
      } else {
        expect(() => steps[to](sheet)).toThrow(InvalidStatusTransitionError);
      }
    }
  });

  it.each<[TimesheetStatus, string]>([
    ["Submitted", "timesheet_submitted"],
    ["Approved", "timesheet_approved"],
  ])("locks the entries while %s", (status, code) => {
    const sheet = at(status);
    expect(brokenRule(() => sheet.log(work(), member(), project(), Now))).toBe(code);
    expect(brokenRule(() => sheet.changeEntry(1, work(), member(), project(), Now))).toBe(code);
    expect(brokenRule(() => sheet.removeEntry(1))).toBe(code);
  });

  it("lets a rejected week be corrected and submitted again without the old decision", () => {
    const sheet = at("Rejected");
    expect(sheet.state).toMatchObject({ rejectionReason: "Wrong project", decidedBy: "user3" });
    sheet.changeEntry(1, work({ hours: 2 }), member(), project({}, 2), Now);
    sheet.submit("user2", Now);
    expect(sheet.state).toMatchObject({ status: "Submitted", rejectionReason: null, decidedBy: null, decidedAt: null });
  });

  it("needs time to submit and a reason to reject", () => {
    const sheet = timesheet();
    sheet.removeEntry(1);
    expect(brokenRule(() => sheet.submit("user2", Now))).toBe("timesheet_empty");
    expect(() => sheet.entry(1)).toThrow(NotFoundError);
    expect(brokenRule(() => at("Submitted").reject("  ", "user3", Now))).toBe("required");
  });

  it("raises an event when submitted and when approved", () => {
    expect(at("Approved").dequeueEvents()).toEqual([
      { type: "TimesheetSubmitted", occurredAt: Now, timesheetId: 1, memberId: 1, weekStart: Monday, hours: 4 },
      { type: "TimesheetApproved", occurredAt: Now, timesheetId: 1, memberId: 1, weekStart: Monday, hours: 4, billableHours: 4, approvedBy: "user3" },
    ]);
  });
});
