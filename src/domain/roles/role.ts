import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity } from "../common/entity.js";
import { BusinessRuleError, NotFoundError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { rateFor, type RateTerms } from "./rate-card.js";

export interface RoleState {
  id: number;
  version: number;
  code: string;
  name: string;
  createdAt: Date;
}

export interface RateState extends RateTerms {
  createdBy: string;
  createdAt: Date;
}

export class Rate extends Entity {
  readonly state: Readonly<RateState>;

  constructor(id: number, state: RateState) {
    super(id);
    this.state = state;
  }
}

/** A role with its rate card. Invoices keep the rates they used, so a new rate only affects work not billed yet. */
export class Role extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly MaxHourlyRate = 100_000;

  readonly state: Readonly<RoleState>;
  readonly #state: RoleState;
  #rates: Rate[];

  private constructor(state: RoleState, rates: readonly Rate[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#rates = [...rates];
  }

  static create(code: string, name: string, now: Date): Role {
    const role = new Role({ id: 0, version: 0, code: Guard.code(code, "Code", Role.CodeMaxLength), name: "", createdAt: now }, []);
    role.rename(name);
    return role;
  }

  static restore(state: RoleState, rates: readonly Rate[]): Role {
    return new Role(state, rates);
  }

  get code(): string {
    return this.#state.code;
  }

  get rates(): readonly Rate[] {
    return this.#rates;
  }

  rename(name: string): void {
    this.#state.name = Guard.text(name, "Name", Role.NameMaxLength);
  }

  rateOn(clientId: number, date: DateOnly): RateTerms | undefined {
    return rateFor(
      this.#rates.map((rate) => rate.state),
      clientId,
      date,
    );
  }

  addRate(terms: RateTerms, actor: string, now: Date): Rate {
    if (terms.effectiveTo !== null && terms.effectiveTo < terms.effectiveFrom) {
      throw new BusinessRuleError("invalid_rate_dates", `A rate cannot end on ${terms.effectiveTo}, before it starts on ${terms.effectiveFrom}.`);
    }
    if (this.#rates.some((rate) => rate.state.clientId === terms.clientId && rate.state.effectiveFrom === terms.effectiveFrom)) {
      const scope = terms.clientId === null ? "a standard rate" : "a rate for this client";
      throw new BusinessRuleError("rate_exists", `${this.code} already has ${scope} from ${terms.effectiveFrom}.`);
    }
    const rate = new Rate(0, { ...terms, createdBy: actor, createdAt: now });
    this.#rates.push(rate);
    return rate;
  }

  /** Only a rate that has not started yet can go; a later rate replaces one that has. */
  removeRate(rateId: number, now: Date): void {
    const rate = this.#rates.find((r) => r.id === rateId);
    if (!rate) {
      throw new NotFoundError("Rate", rateId);
    }
    if (rate.state.effectiveFrom <= dateOf(now)) {
      throw new BusinessRuleError("rate_in_effect", `The rate from ${rate.state.effectiveFrom} is in effect; add a newer rate to replace it.`);
    }
    this.#rates = this.#rates.filter((r) => r !== rate);
  }
}
