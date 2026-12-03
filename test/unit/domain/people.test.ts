import { describe, expect, it } from "vitest";
import { Client } from "../../../src/domain/clients/client.js";
import { brokenRule, member, Now } from "../support/test-data.js";

describe("a client", () => {
  it("has a code in capitals and a trimmed name", () => {
    expect(Client.create(" cl-a ", " Client A ", Now).state).toMatchObject({ code: "CL-A", name: "Client A", isActive: true });
    expect(brokenRule(() => Client.create("CL A", "Client A", Now))).toBe("invalid_code");
  });

  it("takes new projects only while active", () => {
    const client = Client.create("CL-A", "Client A", Now);
    client.ensureActive();
    client.setActive(false);
    expect(brokenRule(() => client.ensureActive())).toBe("client_inactive");
    expect(brokenRule(() => client.setActive(false))).toBe("client_already_inactive");
    client.setActive(true);
    expect(brokenRule(() => client.setActive(true))).toBe("client_already_active");
  });
});

describe("a member", () => {
  it("has an email address in lower case", () => {
    expect(member({ email: " Employee001@Example.com " }).state.email).toBe("employee001@example.com");
  });

  it.each([0.75, 24.25])("cannot have a daily limit of %d hours", (dailyLimit) => {
    expect(brokenRule(() => member({ dailyLimit }))).toBe("out_of_range");
  });

  it("can be deactivated once", () => {
    const employee = member();
    employee.setActive(false);
    expect(brokenRule(() => employee.setActive(false))).toBe("member_already_inactive");
  });
});
