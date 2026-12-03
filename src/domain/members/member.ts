import { switchActive } from "../common/active.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";

export interface MemberState {
  id: number;
  version: number;
  code: string;
  name: string;
  email: string;
  roleId: number;
  dailyLimit: number;
  isActive: boolean;
  createdAt: Date;
}

export interface MemberDetails {
  name: string;
  email: string;
  roleId: number;
  dailyLimit: number;
}

/** A new role or daily limit applies to time logged from then on. */
export class Member extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly EmailMaxLength = 200;
  static readonly DefaultDailyLimit = 10;

  readonly state: Readonly<MemberState>;
  readonly #state: MemberState;

  private constructor(state: MemberState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, details: MemberDetails, now: Date): Member {
    const member = new Member({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Member.CodeMaxLength),
      name: "",
      email: "",
      roleId: 0,
      dailyLimit: 0,
      isActive: true,
      createdAt: now,
    });
    member.update(details);
    return member;
  }

  static restore(state: MemberState): Member {
    return new Member(state);
  }

  get code(): string {
    return this.#state.code;
  }

  get dailyLimit(): number {
    return this.#state.dailyLimit;
  }

  update(details: MemberDetails): void {
    this.#state.name = Guard.text(details.name, "Name", Member.NameMaxLength);
    this.#state.email = Guard.text(details.email, "Email", Member.EmailMaxLength).toLowerCase();
    this.#state.roleId = details.roleId;
    this.#state.dailyLimit = Guard.range(details.dailyLimit, "Daily limit", 1, 24);
  }

  setActive(isActive: boolean): void {
    this.#state.isActive = switchActive(this.#state.isActive, isActive, "Member", this.code);
  }

  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("member_inactive", `Member ${this.code} is inactive and cannot log time.`);
    }
  }
}
