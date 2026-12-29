// The two pages opened most, the dashboard and the member portal, ask the database for each part in one statement
// (docs/architecture/scale-hardening.md). This holds the number of statements, and the answers down to how a date, a time
// and an amount are written, because PostgreSQL writes them its own way inside JSON.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const password = `Test-${randomBytes(12).toString("base64url")}`;
const today = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const seeds = [
  `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
   VALUES ('m_1',$1,'M-1','Asha','Rao','active',1,now(),false)`,
  `INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES ('plan_1',$1,'Monthly','',true,1,now())`,
  `INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
   SELECT 'pv_1','plan_1',1,30,100000,'INR',true,20,current_date-100,now() WHERE $1::text IS NOT NULL`,
  `INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at,auto_renew)
   VALUES ('s_1',$1,'m_1','pv_1',${today}-20,${today}+9,'active',100000,'INR','test',now(),true)`,
  `INSERT INTO forge.freezes (id,branch_id,membership_id,start_date,planned_resume_date,remaining_days,status,reason,created_by,created_at)
   VALUES ('f_1',$1,'s_1',${today}+2,${today}+5,7,'scheduled','Trip','test',now())`,
  `INSERT INTO forge.invoices (id,branch_id,member_id,number,status,issue_date,due_date,total_minor,currency,version,created_by,created_at)
   SELECT 'i_'||n,$1,'m_1','INV-'||n,status,${today}-n,${today}-n,5000,'INR',1,'test',now()
   FROM (VALUES (1,'partially_paid'),(2,'open'),(3,'void')) v(n,status)`,
  `INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
   VALUES ('p_1',$1,'m_1',2000,'INR','cash',now(),'test',now())`,
  `INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,created_by,created_at)
   VALUES ('a_1',$1,'p_1','i_1',2000,'test',now())`,
  `INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at)
   VALUES ('r_1',$1,'p_1',500,'Test','test','test',now())`,
  `INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at)
   VALUES ('e_1',$1,'Rent',700,'INR',${today},'Test','test',now())`,
  `INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
   SELECT 'v_'||n,$1,'m_1',now()-n*interval '1 minute',${today}-(n/3),'desk','test',now() FROM generate_series(1,12) n`,
  // Microseconds, which a JavaScript time does not have.
  `INSERT INTO forge.classes (id,branch_id,name,starts_at,ends_at,capacity,status,version,created_by,created_at)
   SELECT 'c_'||n,$1,'Class '||n,('2099-01-0'||n||' 05:30:00.123456+00')::timestamptz,('2099-01-0'||n||' 06:30:00+00')::timestamptz,10,'scheduled',1,'test',now()
   FROM generate_series(1,2) n`,
  `INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at)
   SELECT 'b_'||n,$1,'c_'||n,'m_1',CASE n WHEN 1 THEN 'waitlisted' ELSE 'booked' END,false,'test',now() FROM generate_series(1,2) n`,
  `INSERT INTO forge.announcements (id,branch_id,title,body,audience,publish_at,version,created_by,created_at)
   SELECT 'n_'||n,$1,'News '||n,'Text',audience,now()-n*interval '1 day',1,'test',now()
   FROM (VALUES (1,'members'),(2,'members'),(3,'trainers')) v(n,audience)`,
];

/** With row-level security on, a statement travels between its scope and its COMMIT, still in one trip. */
const statements = (calls: readonly (readonly unknown[])[]) => {
  const sent = calls.map(([sql]) => String(sql));
  return sent.filter(
    (_, i) =>
      !(sent[i]!.includes("forge.purpose") && sent[i + 2] === "COMMIT") &&
      !(sent[i] === "COMMIT" && sent[i - 2]?.includes("forge.purpose")),
  );
};

describe.skipIf(!hasTestServer())("the pages opened most", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let member: Client;
  let branchId = "";
  const day = (offset: number) => new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);

  /** The answer, and the statements the request sent. */
  async function open(client: Client, path: string) {
    const query = vi.spyOn(pg.Client.prototype, "query");
    try {
      const body = await client.ok("GET", path);
      const sent = statements(query.mock.calls).filter((sql) => !sql.includes("auth_throttles"));
      return { body, sent };
    } finally {
      query.mockRestore();
    }
  }

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, password));
    for (const sql of seeds) await database.admin(sql, [branchId]);
    const account = await owner.ok("POST", "/users", {
      email: "member@example.test",
      displayName: "Asha",
      role: "member",
      memberId: "m_1",
      trainerId: null,
      currentPassword: password,
    });
    member = await new Client(database).signIn("member@example.test", account.temporaryPassword);
    await member.ok("POST", "/auth/change-password", {
      currentPassword: account.temporaryPassword,
      newPassword: `${password}-member`,
    });
  }, 180_000);
  afterAll(async () => {
    await database?.drop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("opens the member portal with the session, the member and one statement for the rest", async () => {
    const { body, sent } = await open(member, "/portal");
    expect(sent).toHaveLength(3);
    expect(body.trainer).toBeNull();
    expect(body.member).toEqual({
      member: {
        id: "m_1",
        memberCode: "M-1",
        firstName: "Asha",
        lastName: "Rao",
        phone: null,
        email: null,
        accessStatus: "active",
        currency: "INR",
      },
      memberships: [
        {
          id: "s_1",
          status: "active",
          startDate: day(-20),
          endDate: day(9),
          planName: "Monthly",
          versionNo: 1,
          priceMinor: 100_000,
          currency: "INR",
          cancelEffectiveDate: null,
          autoRenew: true,
          freeze: { status: "scheduled", startDate: day(2), plannedResumeDate: day(5) },
        },
      ],
      invoices: [
        {
          id: "i_1",
          number: "INV-1",
          status: "partially_paid",
          totalMinor: 5000,
          currency: "INR",
          outstandingMinor: 3000,
        },
        { id: "i_2", number: "INV-2", status: "open", totalMinor: 5000, currency: "INR", outstandingMinor: 5000 },
      ],
      recentAttendance: Array.from({ length: 10 }, (_, i) => ({
        id: `v_${i + 1}`,
        gymDay: day(-Math.floor((i + 1) / 3)),
        source: "desk",
      })),
      upcomingBookings: [1, 2].map((n) => ({
        id: `b_${n}`,
        classId: `c_${n}`,
        className: `Class ${n}`,
        startsAt: `2099-01-0${n}T05:30:00.123Z`,
        status: n === 1 ? "waitlisted" : "booked",
        deliveryMode: "in_person",
        meetingUrl: null,
        location: null,
      })),
      announcements: [1, 2].map((n) => ({ id: `n_${n}`, title: `News ${n}`, body: "Text" })),
      timeZone: "Asia/Kolkata",
    });
  });

  it("opens the dashboard with the session and one statement for each part", async () => {
    // A server process looks once whether the summary tables exist, so only its first dashboard sends that too.
    const first = await open(owner, "/overview?include=insights,classes,audit");
    expect(first.sent.filter((sql) => sql.includes("to_regclass"))).toHaveLength(1);
    expect(first.sent).toHaveLength(6);
    const { body, sent } = await open(owner, "/overview?include=insights,classes,audit");
    expect(sent).toHaveLength(5);
    expect(body.included.unavailable).toEqual([]);
    expect(body).toMatchObject({ branchName: "Main", currency: "INR", gymDay: day(0), outstandingMinor: 8000 });
    expect(body.included.insights).toMatchObject({
      fromDay: day(-29),
      toDay: day(0),
      currency: "INR",
      grossPaymentsMinor: 2000,
      refundsMinor: 500,
      netCashCollectedMinor: 1500,
      netExpensesMinor: 700,
      checkInsCount: 12,
      attendanceSeries: [
        { day: day(-4), count: 1 },
        { day: day(-3), count: 3 },
        { day: day(-2), count: 3 },
        { day: day(-1), count: 3 },
        { day: day(0), count: 2 },
      ],
      attention: { overdueMaintenanceCount: 0, openReconciliationIncidentsCount: 0, dueLeadFollowUpsCount: 0 },
    });
  });

  it("starts the financial year in the branch's own month", async () => {
    const [year, month] = [Number(day(0).slice(0, 4)), Number(day(0).slice(5, 7))];
    const { fromDay } = await owner.ok("GET", "/insights/summary?period=ytd");
    expect(fromDay).toBe(`${month < 4 ? year - 1 : year}-04-01`);
  });

  it("reads all alerts in one statement", async () => {
    await database.admin(
      `INSERT INTO forge.payment_webhook_events (id,branch_id,provider,external_event_id,event_type,signature_verified,
         reconciliation_status,amount_minor,currency,received_at)
       VALUES ('w_1',$1,'razorpay','evt_1','payment.failed',true,'unmatched',900,'INR',now())`,
      [branchId],
    );
    await open(owner, "/alerts"); // the first one in a process also looks whether a newer column is there
    const { body, sent } = await open(owner, "/alerts");
    expect(sent).toHaveLength(2);
    expect(body).toMatchObject({
      gymDay: day(0),
      expiringPlans: {
        count: 1,
        windowDays: 14,
        items: [{ membershipId: "s_1", endDate: day(9), planName: "Monthly" }],
      },
      overdueDues: { count: 2, outstandingMinor: 8000 },
      inactiveMembers: { count: 0, expired: 0, frozen: 0, noPlan: 0 },
      failedPayments: { count: 1, days: 7, items: [{ id: "w_1", amountMinor: 900 }] },
    });
  });

  // Every statement is one trip to the database, so these numbers are the waiting time of the desk's saves.
  it("saves a check-in, a booking, a payment and a new membership in few trips", async () => {
    await database.admin(
      `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
       SELECT 'm_'||n,$1,'M-'||n,'Ravi','Rao','active',1,now(),false FROM generate_series(2,3) n`,
      [branchId],
    );
    await database.admin(
      `INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
       VALUES ('s_2',$1,'m_2','pv_1',${today}-1,${today}+28,'active',100000,'INR','test',now())`,
      [branchId],
    );
    await database.admin(
      `INSERT INTO forge.classes (id,branch_id,name,starts_at,ends_at,capacity,status,version,created_by,created_at)
       VALUES ('c_9',$1,'Spin',now()+interval '1 day',now()+interval '25 hours',1,'scheduled',1,'test',now())`,
      [branchId],
    );
    const query = vi.spyOn(pg.Client.prototype, "query");
    try {
      const save = async (path: string, body: object, key?: string) => {
        query.mockClear();
        const answer = await owner.ok("POST", path, body, key ? { "idempotency-key": key } : {});
        const sent = statements(query.mock.calls).filter((sql) => !/auth_throttles|to_regclass/.test(sql));
        return { answer, trips: sent.length };
      };
      const checkIn = await save("/check-ins", { memberId: "m_2" });
      const booking = await save("/bookings", { memberId: "m_2", classId: "c_9" }, "one-booking");
      const enrolment = await save(
        "/enrollments",
        { memberId: "m_3", planVersionId: "pv_1", startDate: day(0) },
        "one-membership",
      );
      const payment = await save(
        "/payments",
        { memberId: "m_3", amountMinor: 40_000, currency: "INR", method: "cash" },
        "part-payment",
      );
      expect(checkIn.answer).toMatchObject({ accessStatus: "active", outstandingMinor: 0 });
      expect(booking.answer).toMatchObject({ status: "booked", waitlistPosition: null });
      expect(enrolment.answer).toMatchObject({ invoice: { totalMinor: 100_000 } });
      expect(payment.answer).toMatchObject({ payment: { netAllocatedMinor: 40_000 } });
      expect({
        checkIn: checkIn.trips,
        booking: booking.trips,
        enrolment: enrolment.trips,
        payment: payment.trips,
      }).toEqual({ checkIn: 6, booking: 11, enrolment: 13, payment: 13 });
      const rest = await save(
        "/payments",
        { memberId: "m_3", amountMinor: 60_000, currency: "INR", method: "cash" },
        "the-rest",
      );
      expect(rest.answer).toMatchObject({ payment: { netAllocatedMinor: 60_000 } });
      const [invoice] = await database.admin("SELECT status FROM forge.invoices WHERE member_id='m_3'");
      expect(invoice?.status).toBe("paid");
    } finally {
      query.mockRestore();
    }
  });

  it("saves a payment without reading the branch again, and answers a repeated one from the first", async () => {
    const save = {
      memberId: "m_1",
      amountMinor: 100,
      currency: "INR",
      method: "cash",
      receivedAt: null,
      externalReference: null,
      allocations: [{ invoiceId: "i_2", amountMinor: 100 }],
    };
    const query = vi.spyOn(pg.Client.prototype, "query");
    try {
      const pay = async () => {
        query.mockClear();
        const { id } = await owner.ok("POST", "/payments", save, { "idempotency-key": "one-payment" });
        return { id, sent: statements(query.mock.calls) };
      };
      const first = await pay();
      expect(first.sent.filter((sql) => sql.includes("FROM forge.branches b WHERE"))).toEqual([]);
      expect(first.sent.filter((sql) => sql.includes("forge.idempotency_records"))).toHaveLength(2);
      const again = await pay();
      expect(again.id).toBe(first.id);
      expect(again.sent.some((sql) => sql.includes('INTO forge."payments"'))).toBe(false);
    } finally {
      query.mockRestore();
    }
  });
});
