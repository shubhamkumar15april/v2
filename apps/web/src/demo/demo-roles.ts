// Made-up organization, roles and account for the demo. Read by demo-answers.ts.
import type { components } from "@/generated/api-schema";
import { accessRole } from "@/shared/lib/permissions";
import type { DemoState } from "./types";
import { day, id } from "./demo-answer-parts";

type Dto = components["schemas"];
type Assignment = Dto["RoleAssignmentDto"];

const at = (offset: number, time: string) => new Date(`${day(offset)}T${time}:00+05:30`).toISOString();

const PEOPLE: [name: string, role: Assignment["role"], everywhere: boolean][] = [
  ["Kavya Rao", "org_head", true],
  ["Demo owner", "owner", true],
  ["Ishaan Verma", "manager", false],
  ["Pooja Hegde", "reception", false],
  ["Aarav Menon", "trainer", false],
  ["Rohan Deshmukh", "member", false],
];
const email = (name: string) => `${name.toLowerCase().replace(" ", ".")}@example.com`;

/** What each sample role may give: the Head everything, an Owner receptionists. */
function assignable({ activeRole, branch }: DemoState): Dto["AssignableRoleDto"][] {
  const roles = (
    activeRole === "org_head"
      ? ["org_head", "owner", "manager", "reception"]
      : activeRole === "owner"
        ? ["manager", "reception"]
        : []
  ) as Dto["AssignableRoleDto"]["role"][];
  return roles.map((role) => ({
    role,
    roleName: accessRole(role).name,
    everywhere: (accessRole(role).scopes as readonly string[]).includes("organization"),
    branchIds: (accessRole(role).scopes as readonly string[]).includes("branch") ? [branch.id] : [],
  }));
}

export function demoAssignments(query: URLSearchParams, state: DemoState): Dto["RoleAssignmentPageDto"] {
  const given = assignable(state).map((role) => role.role as string);
  const q = (query.get("q") ?? "").toLowerCase();
  const role = query.get("role");
  const items = PEOPLE.map(([displayName, key, everywhere], i): Assignment => {
    const own = key === state.activeRole;
    const canEnd = !own && given.includes(key);
    return {
      id: id("ra", i + 1),
      userId: id("us", i + 1),
      displayName,
      email: email(displayName),
      status: "active",
      role: key,
      roleName: accessRole(key).name,
      branchId: everywhere ? null : state.branch.id,
      branchName: everywhere ? null : state.branch.name,
      permissions: key === "manager" ? { "payments.refund": true } : {},
      version: 1,
      createdAt: at(-200 + i * 20, "10:00"),
      createdByName: i ? PEOPLE[0]![0] : null,
      own,
      canEnd,
      canChangePermissions: canEnd,
      twoStep: i < 2,
      lastLoginAt: at(-i, "09:15"),
      expiresAt: key === "reception" ? at(21, "00:00") : null,
      reviewedAt: key === "manager" ? null : at(-30, "11:00"),
    };
  });
  return {
    items: items.filter(
      (row) =>
        (!role || row.role === role) &&
        (query.get("review") !== "due" || row.reviewedAt === null) &&
        `${row.displayName} ${row.email}`.toLowerCase().includes(q),
    ),
    nextCursor: null,
  };
}

export function demoInvitations(state: DemoState): Dto["InvitationPageDto"] {
  return {
    items: [
      {
        id: "in_01",
        email: "nisha.kulkarni@example.com",
        displayName: "Nisha Kulkarni",
        role: "reception",
        roleName: accessRole("reception").name,
        branchId: state.branch.id,
        branchName: state.branch.name,
        status: "open",
        createdAt: at(-1, "12:30"),
        expiresAt: at(6, "12:30"),
        createdByName: PEOPLE[0]![0],
        canRevoke: assignable(state).length > 0,
      },
    ],
    nextCursor: null,
  };
}

export function demoOrganization(query: URLSearchParams, state: DemoState): Dto["OrganizationDto"] {
  return {
    id: "org_demo",
    name: "Forge Fitness",
    version: 1,
    canRename: state.activeRole === "org_head",
    rolesReady: true,
    emailCodes: true,
    branches: [{ id: state.branch.id, name: state.branch.name }],
    assignable: assignable(state),
    requireTwoStep: false,
    approveNewOwners: true,
    limits: [
      { kind: "refund", currency: state.branch.currency, aboveMinor: 5_000_00 },
      { kind: "discount", currency: state.branch.currency, aboveMinor: 1_000_00 },
    ],
    currencies: [state.branch.currency],
    withoutTwoStep: 1,
    ...(query.has("include")
      ? {
          included: {
            assignments: demoAssignments(new URLSearchParams(), state),
            invitations: demoInvitations(state),
            unavailable: [],
          },
        }
      : {}),
  };
}

/** What waits for a second person in the demo, and what was decided. */
export function demoApprovals(query: URLSearchParams, state: DemoState): Dto["ApprovalPageDto"] {
  const decided = query.get("status") === "decided";
  const own = state.activeRole === "manager";
  const asked: Dto["ApprovalDto"] = {
    id: "ap_01",
    kind: "discount",
    status: "waiting",
    about: "Renewal, Annual",
    personName: "Sneha Iyer",
    reason: "Has been with us for five years",
    amountMinor: 2_500_00,
    currency: state.branch.currency,
    branchName: state.branch.name,
    memberId: null,
    invoiceId: null,
    paymentId: null,
    createdAt: at(0, "08:05"),
    requestedByName: "Ishaan Verma",
    requestedByMe: own,
    decidedAt: null,
    decidedByName: null,
    canApprove: !own,
  };
  const done: Dto["ApprovalDto"] = {
    ...asked,
    id: "ap_02",
    kind: "expense",
    status: "approved",
    about: "Equipment, Fitline Sports",
    personName: null,
    reason: null,
    amountMinor: 14_500_00,
    createdAt: at(-3, "16:20"),
    decidedAt: at(-2, "10:15"),
    decidedByName: PEOPLE[0]![0],
    canApprove: false,
  };
  return { items: [decided ? done : asked], nextCursor: null };
}

export function demoAccount({ activeRole, branch }: DemoState): Dto["AccountDto"] {
  const everywhere = activeRole === "org_head" || activeRole === "owner";
  const name = PEOPLE.find(([, role]) => role === activeRole)![0];
  return {
    displayName: name,
    email: email(name),
    version: 1,
    lastLoginAt: at(0, "08:10"),
    emailVerifiedAt: at(-190, "10:05"),
    emailCodes: true,
    mfa: null,
    roles: [{ role: activeRole, roleName: accessRole(activeRole).name, branchName: everywhere ? null : branch.name }],
    sessions: [
      {
        id: "se_01",
        current: true,
        createdAt: at(-1, "09:05"),
        lastSeenAt: at(0, "08:40"),
        clientSummary: "Chrome on Windows",
      },
      {
        id: "se_02",
        current: false,
        createdAt: at(-4, "18:20"),
        lastSeenAt: at(-1, "21:15"),
        clientSummary: "Safari on iPhone",
      },
    ],
    activity: (
      [
        ["auth.signed_in", "password", -1, "09:05"],
        ["auth.sign_in_failed", null, -1, "09:04"],
        ["user.password_changed", null, -12, "17:40"],
      ] as const
    ).map(([action, method, offset, time], i) => ({
      id: id("ac", i + 1),
      action,
      method,
      occurredAt: at(offset, time),
      ipAddress: "203.0.113.24",
      locked: false,
      byMe: action !== "auth.sign_in_failed",
    })),
    twoStepRequired: false,
  };
}
