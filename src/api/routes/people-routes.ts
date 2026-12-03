import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function clientRoutes(app: FastifyInstance, { clients }: Services): void {
  const base = "/api/clients";
  app.get(base, async (request) => clients.list(request.query));
  app.get(`${base}/:id`, async (request) => clients.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await clients.create(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => clients.rename(actorOf(request), idParam(request), request.body));
  app.post(`${base}/:id/activate`, async (request) => clients.setActive(actorOf(request), idParam(request), true));
  app.post(`${base}/:id/deactivate`, async (request) => clients.setActive(actorOf(request), idParam(request), false));
}

export function roleRoutes(app: FastifyInstance, { roles }: Services): void {
  const base = "/api/roles";
  app.get(base, async (request) => roles.list(request.query));
  app.get(`${base}/:id`, async (request) => roles.get(idParam(request)));
  app.get(`${base}/:id/rate`, async (request) => roles.lookup(idParam(request), request.query));
  app.post(base, async (request, reply) => created(reply, base, await roles.create(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => roles.rename(actorOf(request), idParam(request), request.body));
  app.post(`${base}/:id/rates`, async (request, reply) =>
    reply.code(201).send(await roles.addRate(actorOf(request), idParam(request), request.body)),
  );
  app.delete(`${base}/:id/rates/:rateId`, async (request) =>
    roles.removeRate(actorOf(request), idParam(request), idParam(request, "rateId")),
  );
}

export function memberRoutes(app: FastifyInstance, { members }: Services): void {
  const base = "/api/members";
  app.get(base, async (request) => members.list(request.query));
  app.get(`${base}/:id`, async (request) => members.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await members.create(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => members.update(actorOf(request), idParam(request), request.body));
  app.post(`${base}/:id/activate`, async (request) => members.setActive(actorOf(request), idParam(request), true));
  app.post(`${base}/:id/deactivate`, async (request) => members.setActive(actorOf(request), idParam(request), false));
}
