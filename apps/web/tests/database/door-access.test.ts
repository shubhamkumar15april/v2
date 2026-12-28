// The door on a real PostgreSQL: whatever a save could not tell the device, the five-minute job finishes.
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

/** The devices behind the gateway: "serial/user" → the last day it opens for that person. */
const { door } = vi.hoisted(() => ({
  door: { online: true, calls: 0, users: new Map<string, string>() },
}));
vi.mock("@/server/platform/biometric-idms", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/platform/biometric-idms")>();
  const { Problem } = await import("@/server/domain/problem");
  const reach = () => {
    door.calls += 1;
    if (!door.online) throw new Problem(502, "biometric-gateway-unreachable", "Could not reach the gateway.");
  };
  return {
    ...actual,
    idmsAddUser: async (_config: unknown, user: { userId: string; deviceId: string; accesstimeTo?: string }) => {
      reach();
      door.users.set(`${user.deviceId}/${user.userId}`, String(user.accesstimeTo));
    },
    idmsDeleteUser: async (_config: unknown, user: { userId: string; deviceId: string }) => {
      reach();
      door.users.delete(`${user.deviceId}/${user.userId}`);
    },
    idmsGetPunchData: async () => ({ message: "OK", punches: [] }),
  };
});

import { gymDay } from "@/server/domain/dates";
import { runScheduledJobs } from "@/server/features/scheduled-jobs";
import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const password = `Test-${randomBytes(12).toString("base64url")}`;
const zone = "Asia/Kolkata";
const day = (offset: number) => gymDay(zone, new Date(Date.now() + offset * 86_400_000));

describe.skipIf(!hasTestServer())("door access", { timeout: 30_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId: string;
  let planVersion: string;
  let count = 0;
  let member: string;
  let membership: string;
  let user: string;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, password));
    await owner.ok("PUT", "/integrations/biometrics", {
      baseUrl: "https://devices.example.com",
      apiKey: randomBytes(16).toString("hex"),
      enabled: true,
      currentPassword: password,
    });
    await database.admin(
      `INSERT INTO forge.biometric_devices (id,branch_id,serial_number,device_name,last_synced_at,created_at)
       VALUES ('dev_1',$1,'SN-1','Front door',now(),now())`,
      [branchId],
    );
    await owner.ok("POST", "/plans", {
      name: "Monthly",
      description: "",
      durationDays: 30,
      priceMinor: 100_000,
      maxFreezeDays: 10,
    });
    [{ id: planVersion }] = (await database.admin<{ id: string }>("SELECT id FROM forge.plan_versions")) as [
      { id: string },
    ];
  }, 60_000);

  // Every test starts with one member whose door opens until the end of a membership of 30 days.
  beforeEach(async () => {
    count += 1;
    door.online = true;
    member = `mem_${count}`;
    membership = `ms_${count}`;
    user = `SN-1/${count}`;
    await database.admin("DELETE FROM forge.biometric_member_mappings");
    await database.admin("DELETE FROM forge.biometric_user_removals");
    await database.admin(
      `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
       VALUES ($2::text,$1,$2::text,'Asha','Rao','active',1,now(),false)`,
      [branchId, member],
    );
    await addMembership(membership, day(-10), day(19), "active");
    await owner.ok("POST", "/integrations/biometrics/mappings", {
      memberId: member,
      serial: "SN-1",
      externalUserId: String(count),
    });
    expect(door.users.get(user)).toContain(day(19));
    door.calls = 0;
  });

  afterAll(async () => {
    await database?.drop();
    vi.unstubAllEnvs();
  });

  const addMembership = (id: string, from: string, to: string, status: string) =>
    database.admin(
      `INSERT INTO forge.memberships
         (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,100000,'INR','test',now())`,
      [id, branchId, member, planVersion, from, to, status],
    );

  /** The job at a minute of the hour: 17 compares every device, 22 only finishes marked work. */
  const job = (minute: 17 | 22) =>
    runScheduledJobs(
      new NextRequest("http://localhost/api/internal/jobs", { method: "POST" }),
      new Date(`2026-12-27T09:${minute}:00Z`),
    );
  const later = (table: string, column: string) =>
    database.admin(`UPDATE forge.${table} SET ${column}=now() - interval '1 hour'`);

  it("takes a suspended member off a device that was offline during the save", async () => {
    door.online = false;
    await owner.ok("PUT", `/members/${member}/suspension`, { suspended: true, reason: "Unpaid locker damage" });
    expect(door.users.has(user)).toBe(true);
    expect(await job(22)).toMatchObject({ doors: 0, failures: 0 });

    await later("biometric_member_mappings", "updated_at");
    expect(await job(22)).toMatchObject({ doors: 0, failures: 1 });
    door.online = true;
    await later("biometric_member_mappings", "updated_at");
    expect(await job(22)).toMatchObject({ doors: 1, failures: 0 });
    expect(door.users.has(user)).toBe(false);
  });

  it("remembers a deleted member until the device has let them go", async () => {
    await database.admin("DELETE FROM forge.memberships WHERE id=$1", [membership]);
    door.online = false;
    await owner.change("DELETE", `/members/${member}`, 1, {
      reason: "Entered twice by mistake",
      confirmationText: `DELETE ${member}`,
      currentPassword: password,
    });
    expect(door.users.has(user)).toBe(true);
    door.online = true;
    await later("biometric_user_removals", "next_attempt_at");
    expect(await job(22)).toMatchObject({ doors: 1, failures: 0 });
    expect(door.users.has(user)).toBe(false);
    door.calls = 0;
    expect(await job(17)).toMatchObject({ doors: 0, failures: 0 });
    expect(door.calls).toBe(0);
  });

  it("finds a cancellation that took effect today without anybody saving anything", async () => {
    await database.admin("UPDATE forge.memberships SET status='cancelled' WHERE id=$1", [membership]);
    expect(await job(22)).toMatchObject({ doors: 0 });
    expect(await job(17)).toMatchObject({ doors: 1, failures: 0 });
    expect(door.users.has(user)).toBe(false);
  });

  it("gives the device the new dates once an early renewal starts", async () => {
    await database.admin("UPDATE forge.memberships SET end_date=$2 WHERE id=$1", [membership, day(-1)]);
    await addMembership(`${membership}_next`, day(0), day(29), "active");
    expect(await job(17)).toMatchObject({ doors: 1, failures: 0 });
    expect(door.users.get(user)).toContain(day(29));
    expect(await job(17)).toMatchObject({ doors: 0, failures: 0 });
  });

  it("leaves a membership that simply ran out on the device, with its fingerprint", async () => {
    await database.admin("UPDATE forge.memberships SET start_date=$2, end_date=$3, status='expired' WHERE id=$1", [
      membership,
      day(-31),
      day(-2),
    ]);
    await database.admin("UPDATE forge.biometric_member_mappings SET access_to=now() - interval '1 day'");
    expect(await job(17)).toMatchObject({ doors: 0, failures: 0 });
    expect(door.calls).toBe(0);
    expect(door.users.has(user)).toBe(true);
  });

  it("removes the old number when a member is enrolled again under a new one", async () => {
    await owner.ok("POST", "/integrations/biometrics/mappings", {
      memberId: member,
      serial: "SN-1",
      externalUserId: `${count}-new`,
    });
    expect(door.users.has(`${user}-new`)).toBe(true);
    expect(await job(22)).toMatchObject({ doors: 1, failures: 0 });
    expect(door.users.has(user)).toBe(false);
    expect(door.users.has(`${user}-new`)).toBe(true);
  });
});
