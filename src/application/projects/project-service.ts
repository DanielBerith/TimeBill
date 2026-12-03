import { z } from "zod";
import type { Client } from "../../domain/clients/client.js";
import { budgetUsage, type BudgetUsage, type ProjectHours } from "../../domain/projects/budget.js";
import { Project, ProjectStatuses, type ProjectState, type ProjectStatus } from "../../domain/projects/project.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import type { Transaction } from "../common/ports.js";
import { code, id, number, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Repositories } from "../repositories.js";

const details = {
  name: text(Project.NameMaxLength),
  budgetHours: number({ between: [1, Project.MaxBudgetHours], decimals: 2 }),
  alertPercent: number({ between: [1, 100], decimals: 1 }).default(Project.DefaultAlertPercent),
};

const createRequest = object({ code: code(Project.CodeMaxLength), clientId: id(), ...details });

const updateRequest = object(details);

const projectQuery = z.object({ search: query.text(), clientId: query.id(), status: query.oneOf(ProjectStatuses), ...pagingShape });

export interface ProjectDto extends Omit<ProjectState, "version"> {
  clientCode: string;
  allowedTransitions: ProjectStatus[];
  budget: BudgetUsage;
}

const noHours: ProjectHours = { approved: 0, submitted: 0, draft: 0, billable: 0 };

export class ProjectService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ProjectDto> {
    const filter = parse(projectQuery, input);
    return this.#uow.read((tx) => {
      const page = tx.projects.list(filter);
      const clients = tx.clients.byIds(page.items.map((p) => p.clientId));
      const hours = tx.projects.hours(page.items.map((p) => p.id));
      return mapPage(page, (p) => projectDto(p, clients.get(p.clientId), hours.get(p.id)));
    });
  }

  get(id: number): ProjectDto {
    return this.#uow.read((tx) => describe(tx, found(tx.projects.get(id), "Project", id)));
  }

  create(actor: string, input: unknown): Promise<ProjectDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const client = found(tx.clients.get(request.clientId), "Client", request.clientId);
      client.ensureActive();
      const project = Project.create(request.code, client.id, request, tx.now);
      if (tx.projects.codeTaken(project.code)) {
        throw new ConflictError(`Project code ${project.code} is already in use.`);
      }
      tx.projects.add(project);
      tx.save();
      return projectDto(project, client);
    });
  }

  update(actor: string, id: number, input: unknown): Promise<ProjectDto> {
    const request = parse(updateRequest, input);
    return this.#change(actor, id, (project) => project.update(request));
  }

  close(actor: string, id: number): Promise<ProjectDto> {
    return this.#change(actor, id, (project, now) => project.close(now));
  }

  reopen(actor: string, id: number): Promise<ProjectDto> {
    return this.#change(actor, id, (project) => project.reopen());
  }

  #change(actor: string, id: number, change: (project: Project, now: Date) => void): Promise<ProjectDto> {
    return this.#uow.write(actor, (tx) => {
      const project = found(tx.projects.get(id), "Project", id);
      change(project, tx.now);
      return describe(tx, project);
    });
  }
}

function describe(tx: Transaction<Repositories>, project: Project): ProjectDto {
  return projectDto(project, tx.clients.get(project.clientId), tx.projects.hours([project.id]).get(project.id));
}

function projectDto(project: Project, client: Client | undefined, hours: ProjectHours = noHours): ProjectDto {
  const { version: _version, ...state } = project.state;
  return {
    ...state,
    id: project.id,
    clientCode: client?.code ?? "",
    allowedTransitions: project.allowedTransitions,
    budget: budgetUsage(state.budgetHours, state.alertPercent, hours),
  };
}
