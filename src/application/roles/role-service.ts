import { z } from "zod";
import { dateOf, type DateOnly } from "../../domain/common/dates.js";
import { appliesOn } from "../../domain/roles/rate-card.js";
import { Role, type RateState, type RoleState } from "../../domain/roles/role.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { checkDateRange, code, date, number, object, optionalDate, optionalId, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork } from "../repositories.js";

const createRequest = object({ code: code(Role.CodeMaxLength), name: text(Role.NameMaxLength) });

const renameRequest = object({ name: text(Role.NameMaxLength) });

const rateRequest = object({
  clientId: optionalId(),
  hourlyRate: number({ min: 0, max: Role.MaxHourlyRate, decimals: 2 }),
  effectiveFrom: date(),
  effectiveTo: optionalDate(),
}).superRefine((value, ctx) => checkDateRange(value.effectiveFrom, value.effectiveTo, ctx, "effectiveTo", "effectiveFrom"));

const roleQuery = z.object({ search: query.text(), ...pagingShape });

const lookupQuery = z.object({ clientId: query.requiredId(), date: query.date() });

export interface RateDto extends RateState {
  id: number;
  isCurrent: boolean;
}

export interface RoleDto extends Omit<RoleState, "version"> {
  rates: RateDto[];
}

export interface RateLookupDto {
  roleId: number;
  clientId: number;
  date: DateOnly;
  hourlyRate: number | null;
  source: "Client" | "Standard" | null;
  effectiveFrom: DateOnly | null;
}

export class RoleService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<RoleDto> {
    const filter = parse(roleQuery, input);
    return this.#uow.read((tx) => mapPage(tx.roles.list(filter), (role) => roleDto(role, tx.now)));
  }

  get(id: number): RoleDto {
    return this.#uow.read((tx) => roleDto(found(tx.roles.get(id), "Role", id), tx.now));
  }

  /** The rate the role would be billed at for a client on a date, by default today. */
  lookup(id: number, input: unknown): RateLookupDto {
    const request = parse(lookupQuery, input);
    return this.#uow.read((tx) => {
      const role = found(tx.roles.get(id), "Role", id);
      const client = found(tx.clients.get(request.clientId), "Client", request.clientId);
      const date = request.date ?? dateOf(tx.now);
      const rate = role.rateOn(client.id, date);
      return {
        roleId: role.id,
        clientId: client.id,
        date,
        hourlyRate: rate?.hourlyRate ?? null,
        source: rate ? (rate.clientId === null ? "Standard" : "Client") : null,
        effectiveFrom: rate?.effectiveFrom ?? null,
      };
    });
  }

  create(actor: string, input: unknown): Promise<RoleDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const role = Role.create(request.code, request.name, tx.now);
      if (tx.roles.codeTaken(role.code)) {
        throw new ConflictError(`Role code ${role.code} is already in use.`);
      }
      tx.roles.add(role);
      tx.save();
      return roleDto(role, tx.now);
    });
  }

  rename(actor: string, id: number, input: unknown): Promise<RoleDto> {
    const { name } = parse(renameRequest, input);
    return this.#change(actor, id, (role) => role.rename(name));
  }

  addRate(actor: string, id: number, input: unknown): Promise<RoleDto> {
    const terms = parse(rateRequest, input);
    return this.#uow.write(actor, (tx) => {
      const role = found(tx.roles.get(id), "Role", id);
      if (terms.clientId !== null) {
        found(tx.clients.get(terms.clientId), "Client", terms.clientId);
      }
      role.addRate(terms, tx.actor, tx.now);
      tx.save();
      return roleDto(role, tx.now);
    });
  }

  removeRate(actor: string, id: number, rateId: number): Promise<RoleDto> {
    return this.#change(actor, id, (role, now) => role.removeRate(rateId, now));
  }

  #change(actor: string, id: number, change: (role: Role, now: Date) => void): Promise<RoleDto> {
    return this.#uow.write(actor, (tx) => {
      const role = found(tx.roles.get(id), "Role", id);
      change(role, tx.now);
      return roleDto(role, tx.now);
    });
  }
}

function roleDto(role: Role, now: Date): RoleDto {
  const { version: _version, ...state } = role.state;
  const today = dateOf(now);
  const order = (rate: RateDto) => `${rate.clientId === null ? "" : String(rate.clientId).padStart(10, "0")} ${rate.effectiveFrom}`;
  const rates = role.rates.map((rate) => ({ id: rate.id, ...rate.state, isCurrent: isCurrent(role, rate.state, today) }));
  return { ...state, id: role.id, rates: rates.sort((a, b) => (order(a) < order(b) ? -1 : 1)) };
}

/** In effect today and not replaced by a later rate for the same clients. */
function isCurrent(role: Role, rate: RateState, today: DateOnly): boolean {
  const replaced = role.rates.some(
    ({ state }) => state.clientId === rate.clientId && state.effectiveFrom > rate.effectiveFrom && appliesOn(state, today),
  );
  return appliesOn(rate, today) && !replaced;
}
