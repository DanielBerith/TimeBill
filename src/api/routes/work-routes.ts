import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function projectRoutes(app: FastifyInstance, { projects, invoices }: Services): void {
  const base = "/api/projects";
  app.get(base, async (request) => projects.list(request.query));
  app.get(`${base}/:id`, async (request) => projects.get(idParam(request)));
  app.get(`${base}/:id/invoice-preview`, async (request) => invoices.preview(idParam(request), request.query));
  app.post(base, async (request, reply) => created(reply, base, await projects.create(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => projects.update(actorOf(request), idParam(request), request.body));
  app.post(`${base}/:id/close`, async (request) => projects.close(actorOf(request), idParam(request)));
  app.post(`${base}/:id/reopen`, async (request) => projects.reopen(actorOf(request), idParam(request)));
}

export function timesheetRoutes(app: FastifyInstance, { timesheets }: Services): void {
  const entries = "/api/time-entries";
  app.get(entries, async (request) => timesheets.entries(request.query));
  app.get(`${entries}/:id`, async (request) => timesheets.entry(idParam(request)));
  app.post(entries, async (request, reply) => created(reply, entries, await timesheets.log(actorOf(request), request.body)));
  app.put(`${entries}/:id`, async (request) => timesheets.changeEntry(actorOf(request), idParam(request), request.body));
  app.delete(`${entries}/:id`, async (request, reply) => {
    await timesheets.removeEntry(actorOf(request), idParam(request));
    return reply.code(204).send();
  });

  const base = "/api/timesheets";
  app.get(base, async (request) => timesheets.list(request.query));
  app.get(`${base}/missing`, async (request) => timesheets.missing(request.query));
  app.get(`${base}/:id`, async (request) => timesheets.get(idParam(request)));
  app.post(`${base}/:id/submit`, async (request) => timesheets.submit(actorOf(request), idParam(request)));
  app.post(`${base}/:id/withdraw`, async (request) => timesheets.withdraw(actorOf(request), idParam(request)));
  app.post(`${base}/:id/approve`, async (request) => timesheets.approve(actorOf(request), idParam(request)));
  app.post(`${base}/:id/reject`, async (request) => timesheets.reject(actorOf(request), idParam(request), request.body));
}

export function invoiceRoutes(app: FastifyInstance, { invoices }: Services): void {
  const base = "/api/invoices";
  app.get(base, async (request) => invoices.list(request.query));
  app.get(`${base}/:id`, async (request) => invoices.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await invoices.generate(actorOf(request), request.body)));
  app.post(`${base}/:id/issue`, async (request) => invoices.issue(actorOf(request), idParam(request)));
  app.post(`${base}/:id/discard`, async (request) => invoices.discard(actorOf(request), idParam(request), request.body));
  app.get("/api/unbilled", async (request) => invoices.unbilled(request.query));
}
