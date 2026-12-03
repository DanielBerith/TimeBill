import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "../../../src/application/common/errors.js";
import { found, type Repositories } from "../../../src/application/repositories.js";
import { Client } from "../../../src/domain/clients/client.js";
import { Project } from "../../../src/domain/projects/project.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";
import { applyMigrations, openDatabase, type AppDatabase } from "../../../src/infrastructure/persistence/database.js";
import { createRepositories } from "../../../src/infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../../../src/infrastructure/persistence/unit-of-work.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { EventRecorder } from "../support/client.js";
import { StartTime } from "../support/harness.js";

describe("the unit of work", () => {
  let database: AppDatabase;
  let uow: SqliteUnitOfWork<Repositories>;
  let recorder: EventRecorder;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    applyMigrations(database);
    const events = new EventDispatcher();
    recorder = new EventRecorder();
    events.register("BudgetThresholdReached", recorder.handle);
    uow = new SqliteUnitOfWork<Repositories>(database, new ManualClock(StartTime), events, createRepositories);
    await uow.write("user1", (tx) => {
      tx.clients.add(Client.create("CL-A", "Client A", tx.now));
    });
  });

  afterEach(() => {
    database.close();
  });

  const names = () => uow.read((tx) => tx.clients.list({}).items.map((c) => c.state.name));
  const audits = () => uow.read((tx) => tx.audit.list({}).totalCount);
  const newProject = (now: Date) => Project.create("WEB", 1, { name: "Website", budgetHours: 10, alertPercent: 80 }, now);

  it("undoes everything and publishes nothing when the work fails", async () => {
    const work = uow.write("user1", (tx) => {
      tx.projects.add(newProject(tx.now)).recordUsage(0, 9, tx.now);
      tx.save();
      throw new Error("Stopped halfway.");
    });
    await expect(work).rejects.toThrow("Stopped halfway.");
    expect(uow.read((tx) => tx.projects.list({}).totalCount)).toBe(0);
    expect([audits(), recorder.events]).toEqual([1, []]);
  });

  it("publishes events once the work is saved", async () => {
    await uow.write("user1", (tx) => {
      tx.projects.add(newProject(tx.now)).recordUsage(0, 9, tx.now);
      expect(recorder.events).toEqual([]);
    });
    expect(recorder.received("BudgetThresholdReached")).toHaveLength(1);
  });

  it("refuses to save over a newer version", async () => {
    const work = uow.write("user1", (tx) => {
      const client = found(tx.clients.get(1), "Client", 1);
      database.db.run(sql`update clients set version = version + 1 where id = 1`);
      client.rename("Client B");
    });
    await expect(work).rejects.toThrow(ConflictError);
    expect(names()).toEqual(["Client A"]);
  });

  it("reports a duplicate key as a conflict", async () => {
    const work = uow.write("user1", (tx) => {
      tx.clients.add(Client.create("CL-A", "Client A again", tx.now));
    });
    await expect(work).rejects.toThrow("A record with the same key already exists.");
  });

  it("writes nothing for a record that did not change", async () => {
    await uow.write("user1", (tx) => found(tx.clients.get(1), "Client", 1).rename("Client A"));
    expect([audits(), uow.read((tx) => tx.clients.get(1)?.version)]).toEqual([1, 1]);
  });

  it("gives one instance per record in a transaction", () => {
    uow.read((tx) => expect(tx.clients.get(1)).toBe(tx.clients.list({}).items[0]));
  });
});
