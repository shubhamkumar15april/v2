// Made-up answers for the screens that have no store of their own in the demo. Every person, amount and date here is
// invented; the demo banner says so on every page. Only reads are answered: a write is refused, so the demo never
// claims that something was saved or sent. tests/unit/demo/demo-answers.test.ts compares each answer with the contract.
import type { components } from "@/generated/api-schema";
import { ApiProblemError } from "@/shared/api/client";
import type { DemoState, Role } from "./types";
import { day, id } from "./demo-answer-parts";
import { freshDemoState } from "./demo-dates";
import { demoAccount, demoApprovals, demoAssignments, demoInvitations, demoOrganization } from "./demo-roles";
import { accessStatus, demoReport, outstanding } from "./demo-reports";

type Dto = components["schemas"];

const TZ_OFFSET = "+05:30";

/** A time on that day at the demo branch, as an instant. */
function at(offset: number, time: string): string {
  return new Date(`${day(offset)}T${time}:00${TZ_OFFSET}`).toISOString();
}
const page = <T>(items: T[]) => ({ items, nextCursor: null });

const STAFF = [
  { id: "us_01", displayName: "Demo owner", role: "owner", email: "owner@example.com" },
  { id: "us_02", displayName: "Ishaan Verma", role: "manager", email: "ishaan.verma@example.com" },
  { id: "us_03", displayName: "Pooja Hegde", role: "reception", email: "pooja.hegde@example.com" },
  { id: "us_04", displayName: "Aarav Menon", role: "trainer", email: "aarav.menon@example.com" },
  { id: "us_05", displayName: "Meera Nair", role: "trainer", email: "meera.nair@example.com" },
  { id: "us_06", displayName: "Rohan Deshmukh", role: "member", email: "rohan.deshmukh@example.com" },
];
const staff = (userId: string) => STAFF.find((s) => s.id === userId)!;

function users(): Dto["UserPageDto"] {
  return page(
    STAFF.map((s, i) => ({
      ...s,
      status: "active",
      mustChangePassword: false,
      mfaEnabled: i < 2,
      memberId: s.role === "member" ? "m_01" : null,
      trainerId: s.role === "trainer" ? id("tr", i - 2) : null,
      version: 1,
      createdAt: at(-200 + i * 20, "10:00"),
      branchIds: ["br_indiranagar"],
      temporaryPasswordExpiresAt: null,
    })),
  );
}

function expenses() {
  const rows: [number, string, string, number, string | null][] = [
    [-1, "Utilities", "BESCOM Electricity", 1_845_00, "BILL-88213"],
    [-3, "Maintenance", "FitFix Equipment Care", 780_00, "INV-2041"],
    [-6, "Housekeeping", "Sparkle Cleaning Services", 1_200_00, "HK-114"],
    [-9, "Marketing", "City Print House", 425_00, "CPH-771"],
    [-12, "Supplies", "Aqua Pure Water", 216_00, null],
    [-15, "Equipment", "Fitline Sports", 1_450_00, "FS-206"],
    [-18, "Internet", "FastNet Broadband", 590_00, "FN-10923"],
    [-22, "Supplies", "Towel & Linen Co.", 690_00, "TL-338"],
  ];
  const items: Dto["ExpenseDto"][] = rows.map(([offset, category, supplier, amountMinor, reference], i) => ({
    id: id("ex", i + 1),
    category,
    supplier,
    amountMinor,
    reference,
    currency: "INR",
    expenseDate: day(offset),
    createdAt: at(offset, "11:20"),
    reversesExpenseId: null,
    reversalReason: null,
  }));
  return { ...page(items), netTotalMinor: items.reduce((sum, e) => sum + e.amountMinor, 0) };
}

function inventory(): Dto["InventoryPageDto"] {
  const rows: [string, string, string, number, number, number, number | null, string][] = [
    ["Whey protein 1 kg", "supplement", "tub", 14, 6, 1_850_00, 2_499_00, "NutriHub Distributors"],
    ["Shaker bottle", "merchandise", "piece", 32, 10, 140_00, 299_00, "NutriHub Distributors"],
    ["Protein bar", "supplement", "bar", 5, 24, 62_00, 100_00, "NutriHub Distributors"],
    ["Gym towel", "merchandise", "piece", 41, 15, 110_00, 249_00, "Towel & Linen Co."],
    ["Lifting straps", "merchandise", "pair", 9, 5, 180_00, 399_00, "IronGrip Sports"],
    ["Disinfectant spray", "consumable", "bottle", 3, 8, 95_00, null, "Sparkle Cleaning Services"],
    ["Mineral water 1 L", "beverage", "bottle", 96, 48, 12_00, 20_00, "Aqua Pure Water"],
  ];
  return page(
    rows.map(([name, category, unit, onHand, reorderThreshold, unitCostMinor, salePriceMinor, supplier], i) => ({
      id: id("inv", i + 1),
      name,
      category,
      unit,
      onHand,
      reorderThreshold,
      unitCostMinor,
      salePriceMinor,
      supplier,
      currency: "INR",
      version: 1,
      status: onHand <= reorderThreshold ? "low" : "ok",
    })),
  );
}

const ASSETS: [string, string, string, string][] = [
  ["TRD-01", "Treadmill T7", "Cardio zone", "in_service"],
  ["TRD-02", "Treadmill T7", "Cardio zone", "out_of_service"],
  ["ELP-01", "Elliptical E3", "Cardio zone", "in_service"],
  ["ROW-01", "Rowing machine", "Cardio zone", "in_service"],
  ["RCK-01", "Power rack", "Strength floor", "in_service"],
  ["CBL-01", "Cable crossover", "Strength floor", "in_service"],
  ["LEG-01", "Leg press", "Strength floor", "in_service"],
  ["BIK-04", "Spin bike", "Studio 2", "retired"],
];

function assets(): Dto["AssetPageDto"] {
  return page(
    ASSETS.map(([assetTag, name, location, status], i) => ({
      id: id("as", i + 1),
      assetTag,
      name,
      location,
      status,
      version: 1,
      serialNumber: `SN-${4100 + i * 37}`,
    })),
  );
}

function maintenance() {
  const rows: [string, string, number, string, string | null][] = [
    ["as_02", "Replace the running belt", -2, "in_progress", "us_04"],
    ["as_01", "Lubricate belt and check tension", 4, "open", "us_04"],
    ["as_06", "Inspect cables and pulleys", 9, "open", "us_02"],
    ["as_07", "Tighten sled rollers", -11, "done", "us_04"],
  ];
  return page(
    rows.map(([assetId, description, due, status, assigneeUserId], i) => ({
      id: id("mt", i + 1),
      assetId,
      description,
      dueOn: day(due),
      status,
      assigneeUserId,
      overdue: due < 0 && status !== "done",
      version: 1,
    })),
  );
}

function shifts(query: URLSearchParams) {
  const items = [0, 1, 2, 3, 4, 5].flatMap((d) =>
    (
      [
        ["us_03", "06:00", "14:00", d === 0 ? "Opens the desk" : null],
        ["us_02", "10:00", "18:00", null],
        [d % 2 ? "us_05" : "us_04", "16:00", "21:00", d === 2 ? "Covers the 18:00 class" : null],
      ] as [string, string, string, string | null][]
    ).map(([userId, from, to, note], i) => ({
      id: id("sh", d * 3 + i + 1),
      userId,
      userName: staff(userId).displayName,
      role: staff(userId).role,
      startsAt: at(d, from),
      endsAt: at(d, to),
      note,
      createdBy: "us_02",
      createdAt: at(-3, "17:00"),
    })),
  );
  return { ...page(items), from: query.get("from") ?? day(), to: query.get("to") ?? day(6) };
}

function complaints(query: URLSearchParams): Dto["ComplaintPageDto"] {
  const rows: [string, string, string, string, string, string, string | null, string | null][] = [
    ["m_04", "Priya Subramanian", "facility", "high", "open", "Shower pressure is low", null, null],
    ["m_02", "Ananya Kulkarni", "equipment", "normal", "in_progress", "Treadmill 2 stops by itself", "us_04", null],
    ["m_08", "Divya Sharma", "class", "normal", "open", "Evening yoga starts late", null, null],
    [
      "m_05",
      "Karthik Reddy",
      "billing",
      "low",
      "resolved",
      "Receipt had the old address",
      "us_03",
      "Sent a new receipt.",
    ],
  ];
  const wanted = query.get("status");
  return page(
    rows
      .map(([memberId, memberName, category, priority, status, subject, assignee, resolution], i) => ({
        id: id("cp", i + 1),
        memberId,
        memberName,
        memberCode: `M-0000${memberId.slice(2)}`,
        category,
        priority,
        subject,
        details: "Reported at the front desk.",
        status,
        assigneeUserId: assignee,
        assigneeName: assignee ? staff(assignee).displayName : null,
        resolution,
        createdBy: "us_03",
        createdAt: at(-1 - i * 2, "18:10"),
        updatedAt: at(-i, "12:00"),
        resolvedAt: resolution ? at(-i, "12:00") : null,
        version: 1,
      }))
      .filter((c) => !wanted || c.status === wanted),
  );
}

const NOTICES: [string, string, string, number, number | null][] = [
  ["New Year timings", "The gym opens at 07:00 and closes at 13:00 on 1 January.", "all", -1, 8],
  [
    "Strength workshop on Saturday",
    "A free 60-minute session on squat and deadlift form. Ask the desk for a place.",
    "members",
    -3,
    5,
  ],
  ["Monthly equipment check", "Please finish the cardio checklist before Friday.", "staff", -5, null],
];

function announcements(): Dto["AnnouncementPageDto"] {
  return page(
    NOTICES.map(([title, body, audience, from, until], i) => ({
      id: id("an", i + 1),
      title,
      body,
      audience,
      publishAt: at(from, "09:00"),
      expiresAt: until === null ? null : at(until, "21:00"),
      version: 1,
    })),
  );
}

const LEADS: [string, string, string, string, number | null][] = [
  ["Nikhil", "Rane", "walk_in", "new", 0],
  ["Shreya", "Pillai", "instagram", "new", 1],
  ["Aditya", "Kamath", "referral", "contacted", -1],
  ["Farah", "Khan", "website", "contacted", 2],
  ["Varun", "Shetty", "walk_in", "trial_booked", 3],
  ["Lakshmi", "Menon", "referral", "trial_booked", 1],
  ["Gaurav", "Mehta", "phone", "lost", null],
];

const lead = (i: number) => {
  const [firstName, lastName, source, stage, followUp] = LEADS[i]!;
  return {
    id: id("ld", i + 1),
    firstName,
    lastName,
    phone: `+9190000002${String(i + 1).padStart(2, "0")}`,
    email: `${firstName}.${lastName}@example.com`.toLowerCase(),
    source,
    stage,
    followUpOn: followUp === null ? null : day(followUp),
    ownerUserId: "us_03",
    convertedMemberId: null,
    version: 1,
  };
};

function leads(query: URLSearchParams) {
  const stage = query.get("stage");
  const q = query.get("q")?.toLowerCase();
  const items = LEADS.map((_, i) => ({ ...lead(i), createdAt: at(-i * 2, "12:30") })).filter(
    (l) =>
      (!stage || l.stage === stage) &&
      (!q || `${l.firstName} ${l.lastName} ${l.phone} ${l.email}`.toLowerCase().includes(q)) &&
      (query.get("followUpDue") !== "true" || (l.followUpOn !== null && l.followUpOn <= day())),
  );
  const funnel: Record<string, number> = {};
  for (const [, , , s] of LEADS) funnel[s] = (funnel[s] ?? 0) + 1;
  return { ...page(items), funnel };
}

function leadDetail(leadId: string): Dto["LeadDetailDto"] | null {
  const index = LEADS.findIndex((_, i) => id("ld", i + 1) === leadId);
  if (index < 0) return null;
  return {
    ...lead(index),
    lostReason: LEADS[index]![3] === "lost" ? "Moved to another city" : null,
    trialAt: LEADS[index]![3] === "trial_booked" ? at(1, "18:00") : null,
    details: null,
    activities: [
      {
        id: "la_01",
        type: "call",
        note: "Asked about the quarterly plan and timings.",
        occurredAt: at(-1, "17:20"),
        actorUserId: "us_03",
      },
      {
        id: "la_02",
        type: "visit",
        note: "Walked around the floor.",
        occurredAt: at(-2, "18:05"),
        actorUserId: "us_03",
      },
    ],
    matchingExistingMembers: [],
  };
}

function audit(query: URLSearchParams): Dto["AuditEventPageDto"] {
  const rows: [string, string, string, string, Record<string, unknown>][] = [
    ["us_03", "payment.recorded", "payment", "py_0148", { method: "upi", amountMinor: 249900 }],
    ["us_03", "member.created", "member", "m_12", { source: "walk_in" }],
    ["us_02", "expense.recorded", "expense", "ex_01", { category: "Utilities" }],
    ["us_04", "attendance.marked", "attendance", "at_0932", { source: "class" }],
    ["us_01", "branch.updated", "branch", "br_indiranagar", { field: "address" }],
    ["us_03", "invoice.issued", "invoice", "in_0212", { totalMinor: 249900 }],
    ["us_02", "membership.frozen", "membership", "ms_04", { days: 10 }],
    ["us_01", "user.created", "user", "us_05", { role: "trainer" }],
    ["us_03", "booking.created", "booking", "bk_0311", { status: "booked" }],
    ["us_02", "refund.issued", "refund", "rf_0009", { amountMinor: 50000 }],
    ["us_02", "auth.signed_in", "user", "us_02", { method: "two-step" }],
  ];
  const entity = query.get("entity");
  const q = query.get("q")?.toLowerCase();
  return page(
    rows
      .map(([actorUserId, action, entityType, entityId, metadata], i) => ({
        id: id("au", i + 1),
        occurredAt: at(-Math.floor(i / 3), `${17 - (i % 3) * 3}:${10 + i * 4}`),
        actorUserId,
        actorName: staff(actorUserId).displayName,
        actorRole: staff(actorUserId).role,
        action,
        entityType,
        entityId,
        metadataJson: JSON.stringify(metadata),
        requestId: id("rq", i + 1),
        ipAddress: `203.0.113.${20 + (i % 3)}`,
        branchId: "br_indiranagar",
        branchName: "Indiranagar",
      }))
      .filter(
        (e) =>
          (!entity || e.entityType === entity) && (!q || `${e.action} ${e.entityId} ${e.metadataJson}`.includes(q)),
      ),
  );
}

function retention(): Dto["RetentionDuePageDto"] {
  return page([
    {
      memberId: "m_91",
      memberCode: "M-000091",
      displayName: "Harish Gowda",
      lastMembershipEndDate: day(-1130),
      assessmentCount: 4,
      hasLegalHold: false,
    },
    {
      memberId: "m_92",
      memberCode: "M-000092",
      displayName: "Ritika Bose",
      lastMembershipEndDate: day(-1172),
      assessmentCount: 2,
      hasLegalHold: false,
    },
    {
      memberId: "m_93",
      memberCode: "M-000093",
      displayName: "Manoj Pai",
      lastMembershipEndDate: day(-1240),
      assessmentCount: 6,
      hasLegalHold: true,
    },
  ]);
}

function reconciliation(): Dto["ReconciliationIncidentPageDto"] {
  return page([
    {
      id: "ri_01",
      detectedAt: at(-1, "02:15"),
      category: "stock_mismatch",
      entityType: "inventory_item",
      entityId: "inv_03",
      detailsJson: JSON.stringify({ expected: 7, counted: 5 }),
      status: "open",
      resolutionNote: null,
    },
    {
      id: "ri_02",
      detectedAt: at(-9, "02:15"),
      category: "payment_allocation",
      entityType: "invoice",
      entityId: "in_0198",
      detailsJson: JSON.stringify({ invoiceMinor: 249900, allocatedMinor: 199900 }),
      status: "resolved",
      resolutionNote: "The second payment was moved to this invoice.",
    },
  ]);
}

const DISCLAIMER = "General fitness guidance only. It is not medical advice; ask a doctor before starting.";

function workouts(): Dto["WorkoutPlanListDto"] {
  return {
    disclaimer: DISCLAIMER,
    items: [
      {
        id: "wp_01",
        title: "Beginner strength, 3 days",
        trainerId: "tr_01",
        versions: [
          {
            id: "wv_01",
            versionNo: 1,
            contentJson: JSON.stringify({
              monday: "Squat 3×8, bench press 3×8, row 3×10",
              wednesday: "Deadlift 3×5, overhead press 3×8, plank 3×40 s",
              friday: "Leg press 3×12, pull-down 3×10, push-up 3×12",
            }),
            published: true,
            publishedAt: at(-20, "19:00"),
            createdAt: at(-21, "18:00"),
          },
        ],
      },
      {
        id: "wp_02",
        title: "Mobility for desk workers",
        trainerId: "tr_01",
        versions: [
          {
            id: "wv_02",
            versionNo: 1,
            contentJson: JSON.stringify({ daily: "Hip openers 5 min, thoracic rotation 2×10, band pull-apart 3×15" }),
            published: false,
            publishedAt: null,
            createdAt: at(-2, "18:00"),
          },
        ],
      },
    ],
  };
}

function assessments(): Dto["AssessmentListDto"] {
  const rows: [number, number, number, string | null][] = [
    [-5, 76.4, 21.8, "Good progress on squat depth."],
    [-36, 78.1, 23.0, null],
    [-68, 79.6, 24.2, "First assessment."],
  ];
  return {
    hasActiveConsent: true,
    disclaimer: DISCLAIMER,
    items: rows.map(([offset, weightKg, bodyFatPercent, notes], i) => ({
      id: id("am", i + 1),
      assessedOn: day(offset),
      assessorUserId: "us_04",
      measuresJson: JSON.stringify({ weightKg, bodyFatPercent, waistCm: 84 + i * 2 }),
      notes,
      consentId: "cn_01",
    })),
    consents: [
      {
        id: "cn_01",
        purpose: "assessments",
        evidenceNote: "Given in the member portal",
        grantedAt: at(-70, "10:00"),
        withdrawnAt: null,
      },
    ],
  };
}

/** The portal of the first member and of the first trainer, from the same records as the desk's pages. */
function portal(role: Role, state: DemoState): Dto["PortalDto"] {
  const notices = NOTICES.map(([title, body, audience], i) => ({ id: id("an", i + 1), title, body, audience }));
  const { timeZone, currency } = state.branch;
  const today = state.todayGymDay;
  const now = new Date().toISOString();
  if (role === "trainer") {
    const trainerId = "tr_01";
    return {
      member: null,
      trainer: {
        trainerId,
        assignedMembers: state.trainerAssignments
          .filter((a) => a.trainerId === trainerId && !a.assignedTo)
          .flatMap((a) => state.members.filter((m) => m.id === a.memberId))
          .map((m) => ({ id: m.id, memberCode: m.memberCode, displayName: `${m.firstName} ${m.lastName}` })),
        upcomingClasses: state.classes
          .filter((c) => c.trainerId === trainerId && c.endsAt >= now)
          .map(({ id: classId, name, startsAt, endsAt, capacity, deliveryMode, meetingUrl, location, status }) => ({
            id: classId,
            name,
            startsAt,
            endsAt,
            capacity,
            deliveryMode,
            meetingUrl,
            location,
            status,
          })),
        maintenanceTasks: [
          { id: "mt_02", description: "Lubricate belt and check tension", dueOn: day(4), status: "open", version: 1 },
        ],
        announcements: notices,
        timeZone,
      },
    };
  }
  const member = state.members.find((m) => m.id === "m_01");
  if (role !== "member" || !member) return { member: null, trainer: null };
  return {
    trainer: null,
    member: {
      member: {
        id: member.id,
        memberCode: member.memberCode,
        firstName: member.firstName,
        lastName: member.lastName,
        phone: member.phone,
        email: member.email,
        accessStatus: accessStatus(state, member.id),
        currency,
      },
      memberships: state.memberships
        .filter((s) => s.memberId === member.id)
        .map((s) => {
          const plan = state.plans.find((p) => p.versions.some((v) => v.id === s.planVersionId));
          return {
            id: s.id,
            status: s.status,
            startDate: s.startDate,
            endDate: s.endDate,
            planName: plan?.name ?? "Plan",
            versionNo: plan?.versions.find((v) => v.id === s.planVersionId)?.versionNo ?? 1,
            priceMinor: s.priceMinor,
            currency: s.currency,
            cancelEffectiveDate: s.cancelEffectiveDate,
            autoRenew: false,
            freeze: null,
          };
        }),
      invoices: state.invoices
        .filter((i) => i.memberId === member.id)
        .sort((a, b) => b.issueDate.localeCompare(a.issueDate))
        .map((i) => ({
          id: i.id,
          number: i.number,
          status: i.status,
          totalMinor: i.totalMinor,
          currency: i.currency,
          outstandingMinor: outstanding(state, i),
        })),
      recentAttendance: state.attendance
        .filter((a) => a.memberId === member.id && a.gymDay <= today)
        .sort((a, b) => b.checkedInAt.localeCompare(a.checkedInAt))
        .slice(0, 10)
        .map(({ id: visitId, gymDay, source }) => ({ id: visitId, gymDay, source })),
      upcomingBookings: state.bookings
        .filter((b) => b.memberId === member.id && (b.status === "booked" || b.status === "waitlisted"))
        .flatMap((b) => {
          const cls = state.classes.find((c) => c.id === b.classId && c.endsAt >= now);
          if (!cls) return [];
          const { startsAt, deliveryMode, meetingUrl, location } = cls;
          return [
            {
              id: b.id,
              classId: cls.id,
              className: cls.name,
              startsAt,
              status: b.status,
              deliveryMode,
              meetingUrl,
              location,
            },
          ];
        }),
      announcements: notices.filter((n) => n.audience !== "staff").map(({ id, title, body }) => ({ id, title, body })),
      timeZone,
    },
  };
}

/** No gateway is connected in the demo, so its messages only wait: it never shows one as sent. */
function messages(): Dto["ProviderConnectorListDto"] {
  const rows: [string, string, string, string][] = [
    ["m_03", "Vikram Joshi", "whatsapp", "renewal_due"],
    ["m_06", "Neha Kapoor", "sms", "renewal_due"],
    ["m_12", "Tanvi Rao", "email", "welcome"],
    ["m_04", "Priya Subramanian", "whatsapp", "payment_overdue"],
  ];
  return {
    items: [],
    reminders: rows.map(([memberId, memberName, channel, templateKey], i) => ({
      id: id("rm", i + 1),
      memberId,
      memberCode: `M-0000${memberId.slice(2)}`,
      memberName,
      channel,
      templateKey,
      recipient: channel === "email" ? "member@example.com" : `+9190000000${memberId.slice(2)}`,
      status: "queued",
      attemptCount: 0,
      maxAttempts: 5,
      nextAttemptAt: at(0, "09:00"),
      providerDeliveryId: null,
      lastError: null,
      createdAt: at(-i, "08:30"),
      sentAt: null,
    })),
    paymentEvents: [],
    nextRemindersCursor: null,
    nextEventsCursor: null,
  };
}

function sessions(): Dto["UserSessionsDto"] {
  return {
    items: [
      {
        id: "se_01",
        sessionId: "se_01",
        createdAt: at(-1, "09:05"),
        lastSeenAt: at(0, "08:40"),
        idleExpiresAt: at(1, "08:40"),
        absoluteExpiresAt: at(6, "09:05"),
        clientSummary: "Chrome on Windows",
      },
    ],
  };
}

type Answer = (query: URLSearchParams, role: Role, id: string, state: DemoState) => unknown;

/** The contract's own path of each read, and its answer. Exported for the contract test. */
export const DEMO_READS: Record<string, Answer> = {
  "/api/v1/users": users,
  "/api/v1/organization": (query, _role, _id, state) => demoOrganization(query, state),
  "/api/v1/role-assignments": (query, _role, _id, state) => demoAssignments(query, state),
  "/api/v1/approvals": (query, _role, _id, state) => demoApprovals(query, state),
  "/api/v1/invitations": (_query, _role, _id, state) => demoInvitations(state),
  "/api/v1/me/account": (_query, _role, _id, state) => demoAccount(state),
  "/api/v1/users/{id}/sessions": sessions,
  "/api/v1/expenses": expenses,
  "/api/v1/inventory": inventory,
  "/api/v1/assets": assets,
  "/api/v1/maintenance": maintenance,
  "/api/v1/shifts": shifts,
  "/api/v1/complaints": complaints,
  "/api/v1/announcements": announcements,
  "/api/v1/leads": leads,
  "/api/v1/leads/{id}": (_query, _role, leadId) => leadDetail(leadId),
  "/api/v1/audit": audit,
  "/api/v1/retention/due": retention,
  "/api/v1/admin/reconciliation-incidents": reconciliation,
  "/api/v1/members/{id}/workout-plans": workouts,
  "/api/v1/members/{id}/assessments": assessments,
  "/api/v1/portal": (_query, role, _id, state) => portal(role, state),
  "/api/v1/integrations/providers": messages,
  "/api/v1/reports/{name}": (query, _role, name, state) =>
    demoReport(name, query, state, {
      expenses: expenses().items,
      funnel: leads(new URLSearchParams()).funnel,
    }),
};

const ROUTES = Object.entries(DEMO_READS).map(([path, answer]) => ({
  pattern: new RegExp(`^${path.replace(/\{\w+\}/, "([^/]+)")}$`),
  answer,
}));

/** The sample answer of a read, from `state` where the demo keeps those records; a write, or a read the demo has nothing for, is refused in plain words. */
export function demoAnswer(url: string, method: string, role: Role, state: DemoState = freshDemoState()): unknown {
  const refuse = (status: number, detail: string) =>
    new ApiProblemError(status, { type: "about:blank", title: "Demo", status, detail } as Dto["ProblemDetails"]);
  if (method.toUpperCase() !== "GET") throw refuse(403, "This is a demo with sample data, so nothing is saved here.");
  const { pathname, searchParams } = new URL(url, "http://demo");
  for (const { pattern, answer } of ROUTES) {
    const match = pattern.exec(pathname);
    const body = match && answer(searchParams, role, decodeURIComponent(match[1] ?? ""), state);
    if (body) return body;
  }
  throw refuse(404, "The demo has no sample data for this.");
}
