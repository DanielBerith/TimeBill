import { AuditService } from "./audit/audit-service.js";
import { ClientService } from "./clients/client-service.js";
import { InvoiceService } from "./invoices/invoice-service.js";
import { MemberService } from "./members/member-service.js";
import { ProjectService } from "./projects/project-service.js";
import type { AppUnitOfWork, Repositories } from "./repositories.js";
import { RoleService } from "./roles/role-service.js";
import { TimesheetService } from "./timesheets/timesheet-service.js";

export interface Services {
  clients: ClientService;
  roles: RoleService;
  members: MemberService;
  projects: ProjectService;
  timesheets: TimesheetService;
  invoices: InvoiceService;
  audit: AuditService<Repositories>;
}

export function createServices(uow: AppUnitOfWork): Services {
  return {
    clients: new ClientService(uow),
    roles: new RoleService(uow),
    members: new MemberService(uow),
    projects: new ProjectService(uow),
    timesheets: new TimesheetService(uow),
    invoices: new InvoiceService(uow),
    audit: new AuditService(uow),
  };
}
