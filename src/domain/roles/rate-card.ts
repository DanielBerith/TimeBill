import type { DateOnly } from "../common/dates.js";

export interface RateTerms {
  /** Null for the standard rate, which applies to every client without one of its own. */
  clientId: number | null;
  hourlyRate: number;
  effectiveFrom: DateOnly;
  effectiveTo: DateOnly | null;
}

export function appliesOn(rate: RateTerms, date: DateOnly): boolean {
  return rate.effectiveFrom <= date && (rate.effectiveTo === null || date <= rate.effectiveTo);
}

/** The client's own rate on the date, or else the standard one. The latest start wins. */
export function rateFor<R extends RateTerms>(rates: readonly R[], clientId: number, date: DateOnly): R | undefined {
  const valid = rates.filter((rate) => appliesOn(rate, date));
  const own = valid.filter((rate) => rate.clientId === clientId);
  const pool = own.length > 0 ? own : valid.filter((rate) => rate.clientId === null);
  return pool.reduce<R | undefined>((best, rate) => (best && best.effectiveFrom >= rate.effectiveFrom ? best : rate), undefined);
}
