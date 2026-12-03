import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { round } from "../common/numbers.js";
import { StatusTransitions } from "../common/status-transitions.js";
import { crossedThresholds } from "./budget.js";

export const ProjectStatuses = ["Active", "Closed"] as const;
export type ProjectStatus = (typeof ProjectStatuses)[number];

export interface ProjectState {
  id: number;
  version: number;
  code: string;
  name: string;
  clientId: number;
  budgetHours: number;
  alertPercent: number;
  status: ProjectStatus;
  closedAt: Date | null;
  createdAt: Date;
}

export interface ProjectDetails {
  name: string;
  budgetHours: number;
  alertPercent: number;
}

export interface BudgetThresholdReached extends DomainEvent {
  readonly type: "BudgetThresholdReached";
  readonly projectId: number;
  readonly projectCode: string;
  readonly thresholdPercent: number;
  readonly usedHours: number;
  readonly budgetHours: number;
}

export class Project extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 150;
  static readonly MaxBudgetHours = 100_000;
  static readonly DefaultAlertPercent = 80;
  static readonly Transitions = new StatusTransitions<ProjectStatus>("Project", ProjectStatuses)
    .allow("Active", "Closed")
    .allow("Closed", "Active");

  readonly state: Readonly<ProjectState>;
  readonly #state: ProjectState;

  private constructor(state: ProjectState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, clientId: number, details: ProjectDetails, now: Date): Project {
    const project = new Project({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Project.CodeMaxLength),
      name: "",
      clientId,
      budgetHours: 0,
      alertPercent: 0,
      status: "Active",
      closedAt: null,
      createdAt: now,
    });
    project.update(details);
    return project;
  }

  static restore(state: ProjectState): Project {
    return new Project(state);
  }

  get code(): string {
    return this.#state.code;
  }

  get clientId(): number {
    return this.#state.clientId;
  }

  get allowedTransitions(): ProjectStatus[] {
    return Project.Transitions.allowedFrom(this.#state.status);
  }

  update(details: ProjectDetails): void {
    this.#state.name = Guard.text(details.name, "Name", Project.NameMaxLength);
    this.#state.budgetHours = Guard.range(details.budgetHours, "Budget", 1, Project.MaxBudgetHours);
    this.#state.alertPercent = Guard.range(details.alertPercent, "Alert percentage", 1, 100);
  }

  close(now: Date): void {
    this.#changeStatus("Closed");
    this.#state.closedAt = now;
  }

  reopen(): void {
    this.#changeStatus("Active");
    this.#state.closedAt = null;
  }

  ensureOpen(): void {
    if (this.#state.status === "Closed") {
      throw new BusinessRuleError("project_closed", `Project ${this.code} is closed and takes no more time.`);
    }
  }

  /** Approved hours went from <before> to <after>; each threshold passed on the way is reported once. */
  recordUsage(before: number, after: number, now: Date): void {
    const { alertPercent, budgetHours } = this.#state;
    for (const thresholdPercent of crossedThresholds(budgetHours, [alertPercent, 100], before, after)) {
      this.raise((): BudgetThresholdReached => ({
        type: "BudgetThresholdReached",
        occurredAt: now,
        projectId: this.id,
        projectCode: this.code,
        thresholdPercent,
        usedHours: round(after),
        budgetHours,
      }));
    }
  }

  #changeStatus(to: ProjectStatus): void {
    Project.Transitions.ensureCanTransition(this.#state.status, to);
    this.#state.status = to;
  }
}
