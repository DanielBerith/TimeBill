import { switchActive } from "../common/active.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";

export interface ClientState {
  id: number;
  version: number;
  code: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
}

export class Client extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 150;

  readonly state: Readonly<ClientState>;
  readonly #state: ClientState;

  private constructor(state: ClientState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, name: string, now: Date): Client {
    const client = new Client({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Client.CodeMaxLength),
      name: "",
      isActive: true,
      createdAt: now,
    });
    client.rename(name);
    return client;
  }

  static restore(state: ClientState): Client {
    return new Client(state);
  }

  get code(): string {
    return this.#state.code;
  }

  rename(name: string): void {
    this.#state.name = Guard.text(name, "Name", Client.NameMaxLength);
  }

  setActive(isActive: boolean): void {
    this.#state.isActive = switchActive(this.#state.isActive, isActive, "Client", this.code);
  }

  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("client_inactive", `Client ${this.code} is inactive and cannot take new projects.`);
    }
  }
}
