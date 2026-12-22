import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/server/features/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_flagship", timeZone: "Asia/Kolkata", currency: "INR" })),
}));

import { makeContext } from "@/server/api/context";
import { classRoutes } from "@/server/features/classes";

const startsAt = new Date(Date.now() + 3 * 86_400_000);
const endsAt = new Date(startsAt.getTime() + 3_600_000);

/** A class with capacity 2, both seats booked, and three waitlisted bookings (the second one ineligible). */
function fakeDb(booked = 2) {
  const writes: string[] = [];
  const db = {
    one: vi.fn(async (sql: string) => {
      if (sql.includes("FROM forge.classes c WHERE c.id=$1"))
        return {
          id: "cls_1",
          name: "Spin",
          trainerId: null,
          startsAt,
          endsAt,
          capacity: 2,
          status: "scheduled",
          version: 4,
          deliveryMode: "in_person",
          meetingUrl: null,
          location: null,
        };
      if (sql.includes("count(*)::int AS count FROM forge.bookings")) return { count: booked };
      return null;
    }),
    rows: vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes("b.status='waitlisted'"))
        return [
          { id: "bkg_w1", anonymized: false, eligible: true },
          { id: "bkg_w2", anonymized: false, eligible: false },
          { id: "bkg_w3", anonymized: false, eligible: true },
        ];
      if (sql.startsWith("UPDATE forge.bookings"))
        writes.push(`${sql.split(" SET ")[1]?.split(",")[0]}:${values?.[0]}`);
      return [];
    }),
    transaction: async <T>(fn: () => Promise<T>) => fn(),
  };
  return { db, writes };
}

async function patchCapacity(capacity: number, booked = 2) {
  const { db, writes } = fakeDb(booked);
  const request = new NextRequest("http://localhost/api/v1/classes/cls_1", {
    method: "PATCH",
    headers: { "content-type": "application/json", "if-match": '"4"' },
    body: JSON.stringify({ capacity }),
  });
  const context = makeContext(request, db as never, { id: "cls_1" });
  context.session = {
    id: "sess_1",
    userId: "usr_1",
    role: "manager",
    branchId: "br_flagship",
  } as never;
  const handler = classRoutes.find((route) => route.method === "PATCH" && route.path === "/classes/{id}")!.handler;
  await handler(context);
  return writes;
}

describe("PATCH /classes/{id} capacity increase", () => {
  it("promotes the waitlist into the added seats, skipping ineligible entries", async () => {
    expect(await patchCapacity(4)).toEqual([
      "status='booked':bkg_w1",
      "status='skipped':bkg_w2",
      "status='booked':bkg_w3",
    ]);
  });

  it("promotes only as many as the seats added", async () => {
    expect(await patchCapacity(3)).toEqual(["status='booked':bkg_w1"]);
  });

  it("promotes nobody when capacity is unchanged", async () => {
    expect(await patchCapacity(2)).toEqual([]);
  });
});

describe("PATCH /classes/{id} with free seats left from before", () => {
  it("fills free seats from the waitlist even when capacity is unchanged", async () => {
    expect(await patchCapacity(2, 1)).toEqual(["status='booked':bkg_w1"]);
  });
});
