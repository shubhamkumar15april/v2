export const roles = ["owner", "manager", "reception", "trainer", "member"] as const;
export type Role = (typeof roles)[number];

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
  displayName: string;
  email: string;
  expiresAt: Date;
  mustChangePassword: boolean;
  memberId: string | null;
  trainerId: string | null;
  authUserId: string;
  authSessionId: string;
  /** Set when an API key made the request instead of a signed-in person (`api/public-api.ts`). */
  apiKey?: ApiKeyGrant;
}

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
