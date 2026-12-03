import { describe, expect, it } from "vitest";
import { NotFoundError } from "../../../src/domain/common/errors.js";
import { rateFor } from "../../../src/domain/roles/rate-card.js";
import { brokenRule, Now, rate, role } from "../support/test-data.js";

describe("the rate for a client on a date", () => {
  const rates = [
    rate(800, "2025-01-01"),
    rate(850, "2026-01-01"),
    rate(700, "2026-02-01", { clientId: 7, effectiveTo: "2026-02-28" }),
    rate(720, "2026-02-15", { clientId: 7 }),
  ];

  it.each([
    ["nothing before the first rate", 7, "2024-12-31", undefined],
    ["the standard rate from its first day", 7, "2025-01-01", 800],
    ["the standard rate until the day before the next", 7, "2025-12-31", 800],
    ["the newer standard rate", 7, "2026-01-31", 850],
    ["the client's own rate", 7, "2026-02-14", 700],
    ["the client's newer rate where two overlap", 7, "2026-02-15", 720],
    ["the standard rate for any other client", 8, "2026-02-15", 850],
  ])("is %s", (_case, clientId, date, expected) => {
    expect(rateFor(rates, clientId, date)?.hourlyRate).toBe(expected);
  });

  it("goes back to the standard rate after the client's rate ended", () => {
    const ended = [rate(800), rate(700, "2026-02-01", { clientId: 7, effectiveTo: "2026-02-28" })];
    expect(rateFor(ended, 7, "2026-02-28")?.hourlyRate).toBe(700);
    expect(rateFor(ended, 7, "2026-03-01")?.hourlyRate).toBe(800);
  });

  it("does not depend on the order the rates were added in", () => {
    expect(rateFor([...rates].reverse(), 7, "2026-03-01")?.hourlyRate).toBe(720);
  });
});

describe("a role's rate card", () => {
  it("takes one rate per client and start date", () => {
    const developer = role("DEV", [rate(800), rate(700, "2026-01-01", { clientId: 7 })]);
    expect(developer.rates).toHaveLength(2);
    expect(brokenRule(() => developer.addRate(rate(900), "user1", Now))).toBe("rate_exists");
    expect(brokenRule(() => developer.addRate(rate(900, "2026-01-01", { clientId: 7 }), "user1", Now))).toBe("rate_exists");
  });

  it("does not take a rate that ends before it starts", () => {
    expect(brokenRule(() => role().addRate(rate(900, "2026-04-01", { effectiveTo: "2026-03-31" }), "user1", Now))).toBe("invalid_rate_dates");
  });

  it("lets go of a rate only before it starts", () => {
    const developer = role("DEV", [rate(800, "2026-03-18"), rate(900, "2026-03-19")]);
    developer.rates.forEach((r, i) => r.assignId(i + 1));
    developer.removeRate(2, Now);
    expect(developer.rates.map((r) => r.state.hourlyRate)).toEqual([800]);
    expect(brokenRule(() => developer.removeRate(1, Now))).toBe("rate_in_effect");
    expect(() => developer.removeRate(2, Now)).toThrow(NotFoundError);
  });
});
