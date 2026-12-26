import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { makeContext } from "@/server/api/context";
import { catalogRoutes } from "@/server/features/catalog";
import { leadRoutes } from "@/server/features/leads";
import { memberRoutes } from "@/server/features/members";

const branch = {
  id: "br_1",
  name: "Main",
  timeZone: "Asia/Kolkata",
  currency: "INR",
  defaultCountryCode: "+91",
  financialYearStartMonth: 4,
};
const lead = {
  id: "ld_1",
  firstName: "Riya",
  lastName: "Shah",
  phone: "+919822200001",
  email: null,
  source: "web",
  stage: "new",
  followUpOn: null,
  convertedMemberId: null,
  version: 1,
  details: {},
};
const trainer = {
  id: "tr_1",
  name: "Asha",
  specialty: "Yoga",
  phone: "98",
  email: null,
  status: "active",
  version: 1,
};

/** The database, with or without the update that adds `details`. */
let ready = true;
const writes: { sql: string; values: unknown[] }[] = [];
const db = {
  one: async (sql: string) => {
    if (sql.includes("attname='details'")) return { ready };
    if (sql.includes("FROM forge.leads")) return { ...lead, details: ready ? lead.details : null };
    if (sql.includes("FROM forge.trainers")) return { ...trainer };
    if (sql.includes("member_sequences")) return { last_number: 7 };
    if (sql.includes("FROM forge.branches b")) return branch;
    return null;
  },
  rows: async (sql: string, values: unknown[] = []) => {
    writes.push({ sql, values });
    return [];
  },
  transaction: async <T>(run: () => Promise<T>) => run(),
};
const stored = (table: string) => writes.filter((w) => w.sql.includes(`UPDATE forge.${table} SET details`));

async function call(
  routes: typeof leadRoutes,
  method: string,
  path: string,
  body: unknown,
  params: Record<string, string> = {},
) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", "if-match": '"1"' },
    body: JSON.stringify(body),
  });
  const context = makeContext(request, db as never, params);
  context.session = { id: "s", userId: "u", role: "owner", branchId: "br_1" } as never;
  const found = routes.find((r) => r.method === method && r.path === path)!;
  return (await found.handler(context)) as Record<string, unknown>;
}

beforeEach(() => {
  ready = true;
  writes.length = 0;
});

const person = { firstName: "Dev", lastName: "Rao", phone: "9822200061", email: "d@example.com" };

describe("optional details of members and enquiries", () => {
  it("stores only what was given, with the emergency number in international format", async () => {
    await call(memberRoutes, "POST", "/members", {
      ...person,
      details: { dateOfBirth: "1990-05-12", address: "", emergencyName: " Ravi ", emergencyPhone: "9822200062" },
    });
    expect(stored("members")).toHaveLength(1);
    expect(JSON.parse(String(stored("members")[0]!.values[1]))).toEqual({
      dateOfBirth: "1990-05-12",
      emergencyName: "Ravi",
      emergencyPhone: "+919822200062",
    });
  });

  it.each([
    [{ dateOfBirth: "2999-01-01" }, "Date of birth must be in the past."],
    [{ dateOfBirth: "12/05/1990" }, "Invalid dateOfBirth. Use YYYY-MM-DD."],
    [{ gender: "robot" }, "Invalid gender."],
    [{ emergencyPhone: "12" }, "The emergency contact's mobile number is not valid."],
    [{ goal: "x".repeat(201) }, "goal is required and must be at most 200 characters."],
    [[], "Expected a JSON object."],
  ])("refuses %j", async (details, message) => {
    await expect(call(memberRoutes, "POST", "/members", { ...person, details })).rejects.toMatchObject({ message });
  });

  it("leaves an enquiry's details alone when they are not sent, and replaces them when they are", async () => {
    await call(leadRoutes, "PATCH", "/leads/{id}", { firstName: "Riya" }, { id: "ld_1" });
    expect(stored("leads")).toHaveLength(0);
    await call(leadRoutes, "PATCH", "/leads/{id}", { details: { goal: "Strength" } }, { id: "ld_1" });
    expect(stored("leads")[0]!.values).toEqual(["ld_1", '{"goal":"Strength"}']);
  });

  it("before the database update, saves without them and says why it cannot store them", async () => {
    ready = false;
    await expect(call(leadRoutes, "PATCH", "/leads/{id}", { firstName: "Riya" }, { id: "ld_1" })).resolves.toBeTruthy();
    await expect(call(memberRoutes, "POST", "/members", { ...person, details: { goal: "" } })).resolves.toBeTruthy();
    expect(stored("members")).toHaveLength(0);
    await expect(
      call(memberRoutes, "POST", "/members", { ...person, details: { goal: "Strength" } }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("need the latest database update first") });
  });
});

describe("PATCH /trainers/{id}", () => {
  it("keeps what is left out or null, clears an empty phone, and never changes the status", async () => {
    const saved = await call(
      catalogRoutes,
      "PATCH",
      "/trainers/{id}",
      { name: " Asha R ", phone: "", specialty: null, status: "inactive" },
      { id: "tr_1" },
    );
    expect(saved).toEqual({ ...trainer, name: "Asha R", phone: null, version: 2 });
  });
});
