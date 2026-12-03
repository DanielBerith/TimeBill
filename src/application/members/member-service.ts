import { z } from "zod";
import { Member, type MemberState } from "../../domain/members/member.js";
import type { Role } from "../../domain/roles/role.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import type { Transaction } from "../common/ports.js";
import { code, email, id, number, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Repositories } from "../repositories.js";

const details = {
  name: text(Member.NameMaxLength),
  email: email(Member.EmailMaxLength),
  roleId: id(),
  dailyLimit: number({ between: [1, 24], decimals: 2 }).default(Member.DefaultDailyLimit),
};

const createRequest = object({ code: code(Member.CodeMaxLength), ...details });

const updateRequest = object(details);

const memberQuery = z.object({ search: query.text(), roleId: query.id(), isActive: query.boolean(), ...pagingShape });

export interface MemberDto extends Omit<MemberState, "version"> {
  roleCode: string;
}

export class MemberService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<MemberDto> {
    const filter = parse(memberQuery, input);
    return this.#uow.read((tx) => {
      const page = tx.members.list(filter);
      const roles = tx.roles.byIds(page.items.map((m) => m.state.roleId));
      return mapPage(page, (m) => memberDto(m, roles.get(m.state.roleId)));
    });
  }

  get(id: number): MemberDto {
    return this.#uow.read((tx) => describe(tx, found(tx.members.get(id), "Member", id)));
  }

  create(actor: string, input: unknown): Promise<MemberDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const role = found(tx.roles.get(request.roleId), "Role", request.roleId);
      const member = Member.create(request.code, request, tx.now);
      if (tx.members.codeTaken(member.code)) {
        throw new ConflictError(`Member code ${member.code} is already in use.`);
      }
      tx.members.add(member);
      tx.save();
      return memberDto(member, role);
    });
  }

  update(actor: string, id: number, input: unknown): Promise<MemberDto> {
    const request = parse(updateRequest, input);
    return this.#uow.write(actor, (tx) => {
      const member = found(tx.members.get(id), "Member", id);
      const role = found(tx.roles.get(request.roleId), "Role", request.roleId);
      member.update(request);
      return memberDto(member, role);
    });
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<MemberDto> {
    return this.#uow.write(actor, (tx) => {
      const member = found(tx.members.get(id), "Member", id);
      member.setActive(isActive);
      return describe(tx, member);
    });
  }
}

function describe(tx: Transaction<Repositories>, member: Member): MemberDto {
  return memberDto(member, tx.roles.get(member.state.roleId));
}

function memberDto(member: Member, role: Role | undefined): MemberDto {
  const { version: _version, ...state } = member.state;
  return { ...state, id: member.id, roleCode: role?.code ?? "" };
}
