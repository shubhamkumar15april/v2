import "server-only";
import { adminRoutes } from "../features/admin";
import { alertRoutes } from "../features/alerts";
import { backOfficeRoutes } from "../features/backoffice";
import { complaintRoutes } from "../features/complaints";
import { frontDeskRoutes } from "../features/frontdesk";
import { renewalRoutes } from "../features/renewals";
import { billingRoutes } from "../features/billing";
import { biometricRoutes } from "../features/biometrics";
import { catalogRoutes } from "../features/catalog";
import { classRoutes } from "../features/classes";
import { mfaRoutes } from "../features/identity/mfa";
import { authRoutes } from "../features/identity/routes";
import { importRoutes } from "../features/imports";
import { integrationRoutes } from "../features/integrations";
import { leadRoutes } from "../features/leads";
import { memberRoutes } from "../features/members";
import { membershipRoutes } from "../features/memberships";
import { operationRoutes } from "../features/operations";
import { portalRoutes } from "../features/portal";
import { privacyRoutes } from "../features/privacy";
import { reportRoutes } from "../features/reports";
import type { Route } from "./context";
import { workspaceRoutes } from "./workspaces";

const featureRoutes: readonly Route[] = [
  ...authRoutes,
  ...mfaRoutes,
  ...billingRoutes,
  ...biometricRoutes,
  ...adminRoutes,
  ...catalogRoutes,
  ...classRoutes,
  ...memberRoutes,
  ...leadRoutes,
  ...membershipRoutes,
  ...operationRoutes,
  ...portalRoutes,
  ...privacyRoutes,
  ...reportRoutes,
  ...importRoutes,
  ...integrationRoutes,
  ...frontDeskRoutes,
  ...complaintRoutes,
  ...backOfficeRoutes,
  ...renewalRoutes,
  ...alertRoutes,
  {
    method: "GET",
    path: "/health",
    access: "public",
    async handler({ db }) {
      await db.one("SELECT 1");
      return { status: "ok", database: "connected", timestampUtc: new Date().toISOString() };
    },
  },
];

/** Feature operations plus the aggregated screen reads composed from them. */
export const routes: readonly Route[] = [...featureRoutes, ...workspaceRoutes(featureRoutes)];
