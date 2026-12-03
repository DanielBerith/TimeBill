import { z } from "zod";
import { Client, type ClientState } from "../../domain/clients/client.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork } from "../repositories.js";

const createRequest = object({ code: code(Client.CodeMaxLength), name: text(Client.NameMaxLength) });

const renameRequest = object({ name: text(Client.NameMaxLength) });

const clientQuery = z.object({ search: query.text(), isActive: query.boolean(), ...pagingShape });

export type ClientDto = Omit<ClientState, "version">;

export class ClientService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ClientDto> {
    const filter = parse(clientQuery, input);
    return this.#uow.read((tx) => mapPage(tx.clients.list(filter), clientDto));
  }

  get(id: number): ClientDto {
    return this.#uow.read((tx) => clientDto(found(tx.clients.get(id), "Client", id)));
  }

  create(actor: string, input: unknown): Promise<ClientDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const client = Client.create(request.code, request.name, tx.now);
      if (tx.clients.codeTaken(client.code)) {
        throw new ConflictError(`Client code ${client.code} is already in use.`);
      }
      tx.clients.add(client);
      tx.save();
      return clientDto(client);
    });
  }

  rename(actor: string, id: number, input: unknown): Promise<ClientDto> {
    const { name } = parse(renameRequest, input);
    return this.#change(actor, id, (client) => client.rename(name));
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<ClientDto> {
    return this.#change(actor, id, (client) => client.setActive(isActive));
  }

  #change(actor: string, id: number, change: (client: Client) => void): Promise<ClientDto> {
    return this.#uow.write(actor, (tx) => {
      const client = found(tx.clients.get(id), "Client", id);
      change(client);
      return clientDto(client);
    });
  }
}

function clientDto(client: Client): ClientDto {
  const { version: _version, ...state } = client.state;
  return { ...state, id: client.id };
}
