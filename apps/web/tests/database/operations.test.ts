// The BFF against a real PostgreSQL 17, with the rights of forge_runtime. One gym is set up from nothing and used by
// every role; then every read is made by every role that may make it. The other suites use a stand-in database, which
// accepts any statement: it cannot see invalid SQL, a missing grant or a constraint.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));
// The address check looks the host up in DNS; the stand-in below answers instead of the host.
vi.mock("@/server/platform/outbound-security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/outbound-security")>()),
  assertSafeOutboundTarget: async (url: string) => new URL(url),
}));

import { pageIncludes } from "@/server/api/page-includes";
import { routes } from "@/server/api/registry";
import { roles, type Role } from "@/server/domain/access";
import { answered, Client, type Body } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { setUpGym } from "./support/gym";
import { fakeFetch } from "./support/fake-outside";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";
import { totp } from "./support/totp";

/**
 * Operations this suite does not run, each with the reason. Everything else in the registry has to answer 2xx here at
 * least once, so a new operation without a database test fails until it is tested or its reason is written down.
 */
const notRun: Record<string, string> = {
  "POST /refund-requests/{id}/decision": "needs a refund limit: access-safety.test.ts runs it",
  "POST /approvals/{id}/decision": "needs a limit: approvals.test.ts runs it",
  "POST /imports/members/preview": "the Supabase edge function reads the file",
  "POST /integrations/biometrics/devices/sync": "asks the device server",
  "POST /integrations/biometrics/devices/{serial}/commands": "asks the device server",
  "GET /integrations/biometrics/commands": "asks the device server",
  "POST /integrations/biometrics/device-users": "asks the device server",
  "POST /integrations/biometrics/mappings": "asks the device server",
  "DELETE /integrations/biometrics/mappings/{id}": "asks the device server",
  "POST /integrations/biometrics/mappings/{id}/resync": "asks the device server",
  "POST /integrations/biometrics/punches/ingest": "asks the device server",
  "POST /integrations/biometrics/reconcile-all": "asks the device server",
  ...Object.fromEntries(
    [
      "POST /auth/otp",
      "POST /auth/otp/verify",
      "POST /auth/recovery",
      "POST /auth/recovery/confirm",
      "POST /auth/invitations/lookup",
      "POST /auth/invitations/accept",
      "POST /me/email-verification",
      "POST /me/email-verification/confirm",
      "PATCH /me/account",
      "POST /me/sessions/{id}/revoke",
      "GET /organization",
      "PATCH /organization",
      "GET /role-assignments",
      "POST /role-assignments",
      "PATCH /role-assignments/{id}",
      "POST /role-assignments/{id}/revoke",
      "GET /invitations",
      "POST /invitations",
      "POST /invitations/{id}/revoke",
    ].map((operation) => [operation, "needs roles in force: organization-roles.test.ts runs it"]),
  ),
};

const password = `Test-${randomBytes(12).toString("base64url")}`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

describe.skipIf(!hasTestServer())("every operation on a real database", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  const people = {} as Record<Role, Client>;
  /** Ids of what the journey made, by name. */
  const made: Record<string, string> = {};
  let plan: Body;
  let member: Body;
  let invoice: Body;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    database = await createTestDatabase();
    useAuthDatabase(database);
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  async function newMember(client: Client, name: string): Promise<Body> {
    const phone = `98${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    return client.ok("POST", "/members", {
      firstName: name,
      lastName: "Test",
      phone,
      email: `${name.toLowerCase()}@example.test`,
      notes: null,
      legacyReference: null,
    });
  }

  it("sets up the gym and its first owner", async () => {
    const gym = await setUpGym(database, password);
    made.branch = gym.branchId;
    people.owner = gym.owner;
  });

  it("makes plans, a trainer, a second branch and settings", async () => {
    const { owner } = people;
    plan = await owner.ok("POST", "/plans", {
      name: "Monthly",
      description: "One month",
      durationDays: 30,
      priceMinor: 200_000,
      currency: "INR",
      freezeAllowed: true,
      maxFreezeDays: 10,
      effectiveFrom: null,
    });
    const bigger = await owner.ok("POST", "/plans", {
      name: "Quarterly",
      description: "Three months",
      durationDays: 90,
      priceMinor: 500_000,
      currency: "INR",
      freezeAllowed: false,
      maxFreezeDays: 0,
      effectiveFrom: null,
    });
    const plans = (await owner.ok("GET", "/plans")).items as Body[];
    const versionOf = (id: string) => plans.find((p) => p.id === id);
    made.planVersion = versionOf(plan.id).versions?.[0]?.id ?? versionOf(plan.id).currentVersion?.id;
    made.biggerVersion = versionOf(bigger.id).versions?.[0]?.id ?? versionOf(bigger.id).currentVersion?.id;
    expect(made.planVersion, JSON.stringify(plans[0])).toBeTruthy();
    await owner.change("PATCH", `/plans/${bigger.id}`, versionOf(bigger.id).version, { description: "Ninety days" });
    await owner.ok("POST", `/plans/${bigger.id}/versions`, {
      durationDays: 90,
      priceMinor: 550_000,
      currency: "INR",
      freezeAllowed: false,
      maxFreezeDays: 0,
      effectiveFrom: day(30),
    });

    made.trainer = (
      await owner.ok("POST", "/trainers", { name: "Asha Coach", specialty: "Strength", phone: null, email: null })
    ).id;

    const coach = ((await owner.ok("GET", "/trainers")).items as Body[]).find((t) => t.id === made.trainer);
    await owner.change("PATCH", `/trainers/${made.trainer}`, coach.version, { specialty: "Strength and mobility" });

    const second = await owner.ok("POST", "/branches", { name: "Second", timeZone: "Asia/Kolkata", currency: "INR" });
    made.secondBranch = second.id ?? second.branch.id;
    const listed = ((await owner.ok("GET", "/branches")).items as Body[]).find((b) => b.id === made.secondBranch);
    await owner.change("PATCH", `/branches/${made.secondBranch}`, listed.version, { address: "2 Test Road" });

    const settings = await owner.ok("GET", "/settings");
    await owner.change("PATCH", "/settings", settings.version ?? settings.branch.version, {
      address: "1 Test Road",
      upiVpa: "gym@okbank",
      upiPayeeName: "Test Gym",
      currentPassword: password,
    });
    await owner.ok("PUT", "/me/preferences", { preferencesJson: "{}" });
  });

  it("takes leads, members and memberships", async () => {
    const { owner } = people;
    member = await newMember(owner, "Meera");
    made.member = member.id;
    await owner.change("PATCH", `/members/${member.id}`, member.version, {
      notes: "Prefers mornings",
      details: { dateOfBirth: "1995-04-02", gender: "female", goal: "Run 10 km" },
    });
    expect((await owner.ok("GET", `/members/${member.id}`)).details.goal).toBe("Run 10 km");
    const enrolled = await owner.ok("POST", "/enrollments", {
      memberId: member.id,
      member: null,
      planVersionId: made.planVersion,
      startDate: day(0),
      trainerId: made.trainer,
    });
    invoice = enrolled.invoice;
    made.membership = enrolled.membership.id;
    expect(invoice?.id, JSON.stringify(enrolled)).toBeTruthy();

    const lead = await owner.ok("POST", "/leads", {
      firstName: "Lata",
      lastName: "Lead",
      phone: "9811111111",
      email: "lata@example.test",
      source: "walk_in",
      followUpOn: day(1),
    });
    made.lead = lead.id;
    await owner.ok("POST", `/leads/${lead.id}/activities`, { type: "call", note: "Called back" });
    const current = await owner.ok("GET", `/leads/${lead.id}`);
    await owner.change("PATCH", `/leads/${lead.id}`, current.version ?? current.lead.version, { stage: "contacted" });
    await owner.ok("POST", `/leads/${lead.id}/convert`, {
      confirmExistingMemberId: null,
      planVersionId: null,
      startDate: null,
    });
  });

  it("gives every role a working sign-in", async () => {
    const { owner } = people;
    const accounts: [Role, Record<string, string>][] = [
      ["manager", {}],
      ["reception", {}],
      ["trainer", { trainerId: made.trainer! }],
      ["member", { memberId: made.member! }],
    ];
    for (const [role, link] of accounts) {
      const account = await owner.ok("POST", "/users", {
        email: `${role}@example.test`,
        displayName: `Test ${role}`,
        role,
        memberId: null,
        trainerId: null,
        ...link,
        currentPassword: password,
      });
      made[`${role}User`] = account.user.id;
      const client = await new Client(database).signIn(`${role}@example.test`, account.temporaryPassword);
      const early = await client.send("GET", role === "member" ? "/portal" : "/classes");
      expect(early.body.type).toMatch(/password-change-required$/);
      await client.ok("POST", "/auth/change-password", {
        currentPassword: account.temporaryPassword,
        newPassword: `${password}-${role}`,
      });
      people[role] = client;
    }
  });

  it("keeps the money: payments, refunds, voids and sales", async () => {
    const { owner, reception, manager } = people;
    const pay = (amountMinor: number, invoiceId: string | null, method = "cash") =>
      reception.ok("POST", "/payments", {
        memberId: member.id,
        amountMinor,
        currency: "INR",
        method,
        receivedAt: null,
        externalReference: null,
        allocations: invoiceId ? [{ invoiceId, amountMinor }] : null,
      });
    await reception.ok("PUT", "/cash-desk", { status: "open", openingFloatMinor: 10_000 });
    const payment = await pay(150_000, invoice.id);
    made.payment = payment.id ?? payment.payment.id;
    await owner.ok("POST", `/payments/${made.payment}/refunds`, {
      amountMinor: 50_000,
      reason: "Charged too much",
      deallocations: [{ invoiceId: invoice.id, amountMinor: 50_000 }],
      currentPassword: password,
    });
    const after = await owner.ok("GET", `/invoices/${invoice.id}`);
    expect(Number(after.outstandingMinor ?? after.invoice?.outstandingMinor)).toBe(100_000);

    const item = await manager.ok("POST", "/inventory", {
      name: "Water",
      category: "Drinks",
      unit: "bottle",
      reorderThreshold: 5,
      supplier: "Wholesale",
      unitCostMinor: 1_000,
    });
    await manager.ok("POST", `/inventory/${item.id}/movements`, {
      delta: 20,
      reason: "purchase",
      note: null,
      cost: { amountMinor: 20_000, supplier: "Wholesale", reference: null },
    });
    const stock = ((await manager.ok("GET", "/inventory")).items as Body[]).find((i) => i.id === item.id);
    await manager.change("PUT", `/inventory/${item.id}/sale-price`, stock.version, { salePriceMinor: 2_000 });
    const sale = await reception.ok("POST", "/sales", {
      memberId: member.id,
      lines: [{ itemId: item.id, quantity: 2 }],
    });
    const saleInvoice = sale.invoice?.id ?? sale.invoiceId ?? sale.id;
    const unpaid = await manager.ok("GET", `/invoices/${saleInvoice}`);
    await manager.change("POST", `/invoices/${saleInvoice}/void`, unpaid.version ?? unpaid.invoice.version, {
      reason: "Test sale",
    });
    const expense = await manager.ok("POST", "/expenses", {
      category: "Rent",
      amountMinor: 30_000,
      expenseDate: null,
      supplier: "Landlord",
      reference: null,
    });
    await manager.ok("POST", `/expenses/${expense.id}/void`, { reason: "Entered twice" });
    await reception.ok("PUT", "/cash-desk", { status: "closed", countedMinor: 110_000, note: null });
  });

  it("runs the desk: check-ins, classes, shifts, complaints and equipment", async () => {
    const { owner, manager, reception, trainer } = people;
    const visit = await reception.ok("POST", "/check-ins", { memberId: member.id, source: "desk" });
    await reception.ok("POST", `/check-ins/${visit.id ?? visit.attendance.id}/check-out`);
    const guest = await newMember(reception, "Gita");
    made.guest = guest.id;
    await manager.ok("POST", "/check-ins", { memberId: guest.id, overrideReason: "Trial visit" });

    const lesson = await reception.ok("POST", "/classes", {
      name: "Yoga",
      trainerId: made.trainer,
      startsAt: at(5),
      endsAt: at(6),
      capacity: 1,
    });
    made.class = lesson.id;
    const booking = await reception.ok("POST", "/bookings", { classId: lesson.id, memberId: member.id });
    await reception.ok("POST", `/bookings/${booking.id ?? booking.booking.id}/cancel`);
    const open = await reception.ok("GET", `/classes/${lesson.id}`);
    await reception.change("PATCH", `/classes/${lesson.id}`, open.version ?? open.class.version, { capacity: 5 });

    const shift = await manager.ok("POST", "/shifts", { userId: made.receptionUser, startsAt: at(20), endsAt: at(24) });
    await manager.ok("DELETE", `/shifts/${shift.id}`);
    await manager.ok("POST", "/shifts", { userId: made.receptionUser, startsAt: at(1), endsAt: at(8) });

    const complaint = await reception.ok("POST", "/complaints", {
      memberId: member.id,
      category: "facility",
      subject: "Cold water",
      details: "The shower is cold.",
    });
    await reception.change("PATCH", `/complaints/${complaint.id}`, complaint.version, { status: "in_progress" });

    const asset = await manager.ok("POST", "/assets", {
      assetTag: "T-1",
      name: "Treadmill",
      serialNumber: null,
      location: "Floor",
      purchaseDate: null,
      warrantyUntil: null,
    });
    await manager.change("PATCH", `/assets/${asset.id}`, asset.version, { location: "Cardio" });
    const task = await manager.ok("POST", "/maintenance", {
      assetId: asset.id,
      description: "Oil the belt",
      dueOn: day(3),
      assigneeUserId: made.trainerUser,
    });
    await trainer.change("PATCH", `/maintenance/${task.id}`, task.version, { status: "in_progress" });
    await manager.ok("POST", "/announcements", {
      title: "Holiday",
      body: "Closed on Friday",
      audience: "all_staff",
      publishAt: at(0),
      expiresAt: null,
    });
    await owner.ok("POST", "/admin/reconciliation-incidents/run");
    await database.admin(
      `INSERT INTO forge.reconciliation_incidents (id,branch_id,detected_at,category,entity_type,entity_id,details,status)
       VALUES ('rec_1',$1,now(),'test','invoice',$2,'{}','open')`,
      [made.branch, invoice.id],
    );
    await owner.ok("POST", "/admin/reconciliation-incidents/rec_1/resolve", { resolutionNote: "Checked" });
  });

  it("changes memberships: freeze, renew, change plan, cancel, suspend and transfer", async () => {
    const { owner, manager, reception } = people;
    await reception.ok("PATCH", `/memberships/${made.membership}`, { autoRenew: true });
    await reception.ok("PATCH", `/memberships/${made.membership}`, {
      freeze: { startDate: day(2), plannedResumeDate: day(4), reason: "Travel" },
    });
    // A planned freeze keeps the days it will add, so a renewal waits until it is called off.
    const early = await reception.send("POST", `/memberships/${made.membership}/renew`, {
      planVersionId: made.planVersion,
      startDate: null,
    });
    expect(early.body.type).toMatch(/membership-overlap$/);
    await reception.ok("PATCH", `/memberships/${made.membership}`, { freeze: null });
    const followUp = await reception.ok("POST", `/memberships/${made.membership}/follow-ups`, {
      outcome: "contacted",
      note: "Will renew",
      followUpOn: day(5),
    });
    await reception.ok("POST", `/memberships/${made.membership}/follow-ups/${followUp.id}/close`);
    await reception.ok("POST", `/memberships/${made.membership}/renew`, {
      planVersionId: made.planVersion,
      startDate: null,
    });
    await manager.ok("POST", "/renewals/auto-run");

    const enroll = (memberId: string) =>
      reception.ok("POST", "/enrollments", {
        memberId,
        member: null,
        planVersionId: made.planVersion,
        startDate: day(0),
        trainerId: null,
      });
    const changed = await enroll(made.guest!);
    const next = await manager.ok("POST", `/memberships/${changed.membership.id}/change-plan`, {
      planVersionId: made.biggerVersion,
    });
    await manager.ok("POST", `/memberships/${next.membership?.id ?? next.id}/cancel`, {
      effectiveDate: null,
      reason: "Moving away",
    });
    await manager.ok("PUT", `/members/${made.guest}/suspension`, { suspended: true, reason: "Unpaid" });
    await manager.ok("PUT", `/members/${made.guest}/suspension`, { suspended: false, note: "Paid" });
    const mover = await newMember(reception, "Tara");
    await owner.ok("POST", `/members/${mover.id}/transfer`, { branchId: made.secondBranch, reason: "Lives nearer" });
  });

  it("serves the trainer and the member: workouts, assessments and consents", async () => {
    const { trainer, member: self } = people;
    const workout = await trainer.ok("POST", `/members/${made.member}/workout-plans`, {
      title: "Start",
      contentJson: '{"days":[]}',
    });
    const version = await trainer.ok("POST", `/workout-plans/${workout.id}/versions`, { contentJson: '{"days":[1]}' });
    await trainer.ok("POST", `/workout-plans/${workout.id}/versions/${version.id}/publish`);
    const consent = await self.ok("POST", `/members/${made.member}/consents`, {
      purpose: "assessments",
      evidenceNote: "Agreed in the app",
    });
    await trainer.ok("POST", `/members/${made.member}/assessments`, {
      measuresJson: '{"weightKg":70}',
      notes: "Good",
      assessedOn: null,
    });
    await self.ok("POST", `/consents/${consent.id}/withdraw`);
    await self.ok("POST", "/portal/member/deletion-request", { reason: "Leaving" });
  });

  it("connects providers and takes a webhook payment", async () => {
    const { owner, manager, reception } = people;
    const secret = randomBytes(24).toString("base64url");
    await owner.ok("PUT", "/integrations/providers/payment", {
      provider: "razorpay",
      enabled: true,
      secret,
      keyId: "rzp_test_0123456789abcd",
      keySecret: randomBytes(18).toString("base64url"),
      currentPassword: password,
    });
    await owner.ok("PUT", "/integrations/providers/messaging", {
      provider: "relay",
      enabled: true,
      endpointUrl: "https://relay.example.com/send",
      secret,
      config: {},
    });
    await owner.ok("PUT", "/integrations/biometrics", {
      baseUrl: "https://devices.example.com",
      apiKey: randomBytes(16).toString("hex"),
      enabled: true,
      currentPassword: password,
    });
    await reception.ok("PUT", `/members/${made.member}/messaging-consent`, { smsOptIn: true });
    await reception.ok("POST", "/integrations/reminders", {
      memberId: made.member,
      channel: "sms",
      templateKey: "renewal_reminder",
      payload: {},
    });
    await manager.ok("POST", "/billing/overdue-reminders", { channel: "sms" });
    await manager.ok("POST", "/integrations/reminders/dispatch");

    // Pay now: a payment link is made for the invoice and stopped again.
    const link = await reception.ok("POST", `/invoices/${invoice.id}/online-payment`, { amountMinor: 100_000 });
    await reception.ok("POST", `/invoices/${invoice.id}/online-payment`, { requestId: link.id, cancel: true });

    const event = JSON.stringify({
      event: "payment.captured",
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: `pay_${randomUUID().slice(0, 14).replaceAll("-", "")}`,
            amount: 100_000,
            currency: "INR",
            status: "captured",
            notes: { forge_invoice_id: invoice.id },
          },
        },
      },
    });
    await new Client(database).ok("POST", `/webhooks/payments/${made.branch}`, event, {
      "x-razorpay-signature": createHmac("sha256", secret).update(event).digest("hex"),
    });
    const paid = await reception.ok("GET", `/invoices/${invoice.id}`);
    expect(paid.status ?? paid.invoice.status).toBe("paid");
  });

  it("answers every read for every role that may make it", async () => {
    const { owner } = people;
    const exported = await owner.ok("POST", `/members/${made.member}/privacy-export`);
    await database.admin(
      `INSERT INTO forge.biometric_devices (id,branch_id,serial_number,device_name,last_synced_at,created_at)
       VALUES ('dev_1',$1,'SN-1','Door',now(),now())`,
      [made.branch],
    );
    await database.admin(
      `INSERT INTO forge.biometric_punch_events
         (id,branch_id,device_serial,external_user_id,punch_time_raw,punch_at,ingest_status,created_at)
       VALUES ('bpe_1',$1,'SN-1','42','now',now(),'unmatched',now())`,
      [made.branch],
    );
    const values: Record<string, string[]> = {
      "/members/{id}": [made.member!],
      "/invoices/{id}": [invoice.id],
      "/payments/{id}": [made.payment!],
      "/leads/{id}": [made.lead!],
      "/classes/{id}": [made.class!],
      "/trainers/{id}": [made.trainer!],
      "/users/{id}/sessions": [made.managerUser!],
      "/branches/{id}/history": [made.branch!],
      "/privacy-exports/{token}": [exported.token],
      "/reports/{name}": [
        "cash_summary",
        "outstanding_balances",
        "lead_funnel",
        "membership_status",
        "renewals",
        "attendance",
        "class_bookings",
        "expenses",
        "monthly_accounts",
        "day_book",
      ],
    };
    // Each filter a screen can send is its own piece of SQL.
    const queries: Record<string, string[]> = {
      "/members": [
        "?q=meera",
        ...["active", "frozen", "scheduled", "expired", "none", "inactive"].map((s) => `?status=${s}`),
        "?limit=1",
      ],
      "/invoices": ["?q=meera", "?status=open", "?limit=1"],
      "/payments": ["?limit=1", `?from=${day(-30)}&to=${day(1)}`],
      "/leads": ["?q=lata", "?limit=1"],
      "/expenses": ["?q=rent", `?from=${day(-30)}&to=${day(1)}`],
      "/audit": ["?limit=1", "?q=member"],
      "/users": ["?scope=all", "?q=test"],
      "/complaints": ["?status=in_progress"],
      "/shifts": [`?from=${day(-1)}&to=${day(7)}`],
      "/members/inactive": ["?days=7"],
      "/branches": ["?counts=true"],
      "/branches/overview": ["?period=today", "?period=last-month"],
      "/insights/summary": ["?period=7d", "?period=ytd"],
      "/integrations/biometrics/mappings": ["?q=a", "?status=synced"],
      "/enroll/workspace": [`?memberId=${made.member}`, `?leadId=${made.lead}`],
      "/reports/{name}": [`?from=${day(-30)}&to=${day(1)}`, "?format=csv"],
      "/members/{id}/export": ["?format=csv"],
    };
    const reads = routes.filter((route) => route.method === "GET" && !(`GET ${route.path}` in notRun));
    const everything = (path: string) =>
      pageIncludes[path] ? [`?include=${pageIncludes[path].feeds.map((feed) => feed.key).join(",")}`] : [];
    const broken: string[] = [];
    for (const { path, access } of reads) {
      const allowed = typeof access === "string" ? roles : access;
      const parameter = /\{\w+\}/;
      const key = values[path] ? path : "/members/{id}";
      const paths = parameter.test(path) ? (values[key] ?? []).map((value) => path.replace(parameter, value)) : [path];
      for (const role of allowed) {
        for (const target of paths) {
          for (const query of ["", ...(queries[path] ?? []), ...everything(path)]) {
            const { status, text } = await people[role].send("GET", `${target}${query}`);
            // A role may be refused a particular record (404, 403) or a filter; the server may never fail.
            if (status >= 500) broken.push(`${path}${query} as ${role}: ${status} ${text.slice(0, 200)}`);
          }
        }
      }
    }
    expect(broken).toEqual([]);
  }, 120_000);

  it("opens each page with one read that says what the page's own reads say", async () => {
    // What changes by itself between two reads.
    const steady = (value: unknown) =>
      JSON.stringify(value, (key, inner: unknown) =>
        ["csrfToken", "generatedAt", "lastSeenAt", "expiresAt"].includes(key) ? undefined : inner,
      );
    const week = `from=${at(-24)}&to=${at(168)}`;
    const pages: [Role, string, Record<string, string>][] = [
      [
        "owner",
        "/session",
        {
          branches: "/branches",
          preferences: "/me/preferences",
          overview: "/overview",
          alerts: "/alerts",
          insights: "/insights/summary?period=30d",
          renewals: "/members?renewalDue=true&limit=10",
          classes: "/classes",
        },
      ],
      [
        "owner",
        "/overview",
        {
          insights: "/insights/summary?period=30d",
          renewals: "/members?renewalDue=true&limit=10",
          classes: "/classes",
        },
      ],
      ["owner", "/members?status=active&limit=25", { trainers: "/trainers", overview: "/overview" }],
      [
        "owner",
        `/members/${made.member}`,
        {
          trainers: "/trainers",
          plans: "/plans",
          biometrics: "/integrations/biometrics",
          biometricMappings: `/integrations/biometrics/mappings?memberId=${made.member}`,
        },
      ],
      ["owner", "/attendance?limit=25", { biometrics: "/integrations/biometrics", members: "/members?limit=6" }],
      ["owner", "/integrations/biometrics/punches?limit=5", { biometrics: "/integrations/biometrics" }],
      ["owner", "/classes", { trainers: "/trainers" }],
      ["reception", "/renewals?window=30", { inactive: "/members/inactive?days=14&limit=50" }],
      ["owner", "/maintenance", { assets: "/assets?limit=200", staff: "/users?limit=100" }],
      ["owner", `/shifts?${week}`, { staff: "/users?limit=100" }],
      [
        "owner",
        `/trainers/${made.trainer}`,
        { members: `/members?trainerId=${made.trainer}&limit=50`, classes: `/classes?trainerId=${made.trainer}` },
      ],
    ];
    for (const [role, page, parts] of pages) {
      const include = `include=${Object.keys(parts).join(",")}`;
      const { included, ...own } = await people[role].ok("GET", `${page}${page.includes("?") ? "&" : "?"}${include}`);
      expect(included.unavailable, page).toEqual([]);
      expect(Object.keys(included).sort(), page).toEqual([...Object.keys(parts), "unavailable"].sort());
      expect(steady(own), page).toBe(steady(await people[role].ok("GET", page)));
      for (const [key, single] of Object.entries(parts)) {
        const alone = await people[role].ok("GET", single);
        expect(steady(included[key]), `${page}: ${key} as ${single}`).toBe(steady(alone));
      }
    }
    for (const [role, page, parts] of [
      [
        "owner",
        `/enroll/workspace?memberId=${made.member}`,
        { plans: "/plans", trainers: "/trainers", member: `/members/${made.member}` },
      ],
      ["reception", `/enroll/workspace?leadId=${made.lead}`, { plans: "/plans", lead: `/leads/${made.lead}` }],
    ] as [Role, string, Record<string, string>][]) {
      const opened = await people[role].ok("GET", page);
      expect(opened.unavailable, page).toEqual([]);
      for (const [key, single] of Object.entries(parts)) {
        expect(steady(opened[key]), `${page}: ${key}`).toBe(steady(await people[role].ok("GET", single)));
      }
    }

    // A part the role may not read is left out; it is not a failure, and never someone else's data.
    const trainer = await people.trainer.ok("GET", "/session?include=overview,alerts");
    expect(trainer.included).toEqual({ overview: null, alerts: null, unavailable: [] });
    const portal = await people.member.ok("GET", "/portal?include=assessments");
    expect(portal.included.assessments).not.toBeNull();
    expect(portal.included).not.toHaveProperty("workouts");
    // Only the page's own parts can be asked for, and the page's own query is still checked.
    expect((await people.owner.send("GET", "/classes?include=audit")).status).toBe(400);
    expect((await people.owner.send("GET", "/portal?include=workouts")).status).toBe(403);
    expect((await people.owner.send("GET", "/enroll/workspace?plan=1")).status).toBe(400);

    const visitor = await new Client(database).ok("GET", "/session?include=branches,preferences,overview,alerts");
    expect(visitor.authenticated).toBe(false);
    expect(visitor).not.toHaveProperty("included");
  });

  it("handles a door punch, a device and a checked import file", async () => {
    const { owner, reception } = people;
    await reception.ok("POST", "/integrations/biometrics/punches/bpe_1/resolve", { action: "dismiss" });
    await owner.ok("PUT", "/integrations/biometrics/devices/SN-1/status", { status: "revoked" });
    await owner.ok("PUT", "/integrations/biometrics/devices/SN-1/status", { status: "active" });
    const row = { firstName: "Ila", lastName: "Import", phone: "+919822222222", email: "ila@example.test" };
    await database.admin(
      `INSERT INTO forge.import_previews
         (id,branch_id,created_by,file_hash,total_rows,valid_row_count,parsed_rows,errors,created_at,expires_at)
       SELECT 'imp_1',$1,id,'hash',1,1,$2,'[]',now(),now()+interval '1 hour' FROM forge.users WHERE role='owner'`,
      [made.branch, JSON.stringify([row])],
    );
    const applied = await owner.ok("POST", "/imports/imp_1/apply", { confirm: true, expectedValidRowCount: 1 });
    expect(applied.createdCount).toBe(1);
  });

  it("turns on the authenticator, signs in with it and lets the owner reset it", async () => {
    const { owner, manager } = people;
    const { secretBase32 } = await manager.ok("POST", "/auth/mfa/setup", { currentPassword: `${password}-manager` });
    const enabled = await manager.ok("POST", "/auth/mfa/verify", { code: totp(secretBase32) });
    const confirm = (recoveryCode: string) => ({ currentPassword: `${password}-manager`, recoveryCode });
    const renewed = await manager.ok("POST", "/auth/mfa/recovery-codes", confirm(enabled.recoveryCodes[0]));
    await manager.ok("POST", "/auth/mfa/disable", confirm(renewed.recoveryCodes[0]));
    const again = await manager.ok("POST", "/auth/mfa/setup", { currentPassword: `${password}-manager` });
    const { recoveryCodes } = await manager.ok("POST", "/auth/mfa/verify", { code: totp(again.secretBase32) });
    const login = await manager.ok("POST", "/auth/login", {
      email: "manager@example.test",
      password: `${password}-manager`,
    });
    expect(login.mfaRequired).toBe(true);
    await manager.ok("POST", "/auth/mfa/challenge", {
      challengeToken: login.mfaChallengeToken,
      code: null,
      recoveryCode: recoveryCodes[0],
    });
    await owner.ok("POST", `/users/${made.managerUser}/mfa-reset`, { currentPassword: password });
    await manager.signIn("manager@example.test", `${password}-manager`);
  });

  it("makes, uses, replaces and stops an API key", async () => {
    const { owner } = people;
    const { key, secret } = await owner.ok("POST", "/api-keys", { name: "Website", currentPassword: password });
    await owner.ok("GET", "/api-keys/current", undefined, { authorization: `Bearer ${secret}` });
    await owner.ok("GET", "/api-keys");
    await owner.ok("POST", `/api-keys/${key.id}/rotate`, { currentPassword: password });
    await owner.ok("DELETE", `/api-keys/${key.id}`);
  });

  it("ends with the account and privacy operations that cannot be taken back", async () => {
    const { owner, manager, reception } = people;
    const user = async (id: string) =>
      ((await owner.ok("GET", "/users?scope=all")).items as Body[]).find((u) => u.id === id);
    const receptionist = await user(made.receptionUser!);
    await owner.change("PUT", `/users/${receptionist.id}/branches`, receptionist.version, {
      branchIds: [made.branch, made.secondBranch],
      currentPassword: password,
    });
    await reception.signIn("reception@example.test", `${password}-reception`);
    await reception.ok("POST", "/auth/switch-branch", { branchId: made.secondBranch });
    const again = await user(made.receptionUser!);
    await owner.change("PATCH", `/users/${again.id}`, again.version, {
      displayName: "Front desk",
      currentPassword: password,
    });
    const sessions = (await owner.ok("GET", `/users/${made.managerUser}/sessions`)).items as Body[];
    await owner.ok("POST", `/users/${made.managerUser}/sessions/${sessions[0].sessionId}/revoke`);
    await owner.ok("POST", `/users/${made.managerUser}/reset-password`, { currentPassword: password });
    expect((await manager.send("GET", "/settings")).status).toBe(401);

    const hold = await newMember(owner, "Hema");
    await owner.ok("POST", "/retention/legal-holds", { memberId: hold.id, reason: "Dispute" });
    await owner.ok("POST", "/retention/confirm-delete", { memberIds: [hold.id], currentPassword: password });
    const gone = await newMember(owner, "Anu");
    await owner.ok("POST", `/members/${gone.id}/anonymize`, { reason: "Asked", currentPassword: password });
    const mistake = await newMember(owner, "Dup");
    await owner.change("DELETE", `/members/${mistake.id}`, mistake.version, {
      reason: "Entered twice",
      confirmationText: `DELETE ${mistake.memberCode}`,
      currentPassword: password,
    });
    await owner.ok("POST", "/auth/logout");
  });

  it("has run every operation, except the ones listed with a reason", () => {
    const all = routes.map((route) => `${route.method} ${route.path}`);
    const missing = all.filter((operation) => !answered.has(operation) && !(operation in notRun));
    const stale = Object.keys(notRun).filter((operation) => answered.has(operation) || !all.includes(operation));
    expect({ missing, stale }).toEqual({ missing: [], stale: [] });
  });
});
