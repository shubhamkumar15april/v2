import type { AccessRole, Permission } from "@/generated/permissions";

export const roles = ["owner", "manager", "reception", "trainer", "member"] as const;
export type Role = (typeof roles)[number];

/** A branch as most operations need it. */
export interface Branch {
  id: string;
  name: string;
  timeZone: string;
  currency: string;
  defaultCountryCode: string;
  financialYearStartMonth: number;
  isDefault: boolean;
  version: number;
}

export interface Session {
  id: string;
  userId: string;
  role: Role;
  branchId: string;
  branchName: string;
  branchCurrency: string;
  branchTimeZone: string;
  /** The Owner closed this branch: it takes no new business (`api/closed-branch.ts`). */
  branchClosed: boolean;
  /** The whole branch, read with the sign-in so that a save needs no second trip for it; `branch()` hands it out. */
  branch?: Branch;
  displayName: string;
  email: string;
  expiresAt: Date;
  mustChangePassword: boolean;
  mfaEnabled?: boolean;
  /** The organization asks for two-step sign-in from somebody with this person's role. */
  twoStepRequired?: boolean;
  memberId: string | null;
  trainerId: string | null;
  authUserId: string;
  authSessionId: string;
  /** What this session may do here (domain/permissions.ts). Left out, the role alone decides, as it did before. */
  permissions?: ReadonlySet<Permission>;
  /** The roles held in this branch, strongest rights included; `role` is the one that shapes the pages. */
  roles?: readonly AccessRole[];
  organization?: { id: string; name: string };
  /** Every branch this person may open: what row-level security lets through. Only while that is on. */
  reach?: { organizationId: string; branchIds: string[] };
  /** What this person may do in every branch: the permissions of their roles in the whole organization. */
  everywhere?: ReadonlySet<Permission>;
  /** Only while FORGE_PERMISSIONS=compare: what the assignments would decide differently. */
  differences?: ReadonlySet<Permission>;
  /** Set when an API key made the request instead of a signed-in person (`api/public-api.ts`). */
  apiKey?: ApiKeyGrant;
}

/** Nothing else is open to them until they have set it up. */
export const needsTwoStepSetup = (session: Session) => Boolean(session.twoStepRequired) && session.mfaEnabled !== true;

export interface ApiKeyGrant {
  id: string;
  name: string;
  scopes: string[];
  requestsPerMinute: number;
  requestsPerDay: number;
  requestsToday: number;
}

export const management = ["owner", "manager"] as const;
export const desk = ["owner", "manager", "reception"] as const;
export const owners = ["owner"] as const;
/** Who may start an online payment: the desk for anybody, a member for their own invoices only. */
export const payers = ["owner", "manager", "reception", "member"] as const;
export const staff = ["owner", "manager", "reception", "trainer"] as const;
/** Who reads assets and maintenance tasks. */
export const maintenanceAccess = ["owner", "manager", "trainer"] as const;
/** Who has a portal start page. */
export const portalRoles = ["trainer", "member"] as const;
