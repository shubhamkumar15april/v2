import "server-only";
import { adminRoutes } from "../features/admin";
import { schemaState } from "../platform/schema-version";
import { alertRoutes } from "../features/alerts";
import { apiKeyRoutes } from "../features/api-keys";
import { backOfficeRoutes } from "../features/backoffice";
import { complaintRoutes } from "../features/complaints";
import { frontDeskRoutes } from "../features/frontdesk";
import { renewalRoutes } from "../features/renewals";
import { billingRoutes } from "../features/billing";
import { biometricPunchRoutes } from "../features/biometric-punches";
import { biometricRoutes } from "../features/biometrics";
import { catalogRoutes } from "../features/catalog";
import { classRoutes } from "../features/classes";
import { accountRoutes } from "../features/identity/account";
import { emailCodeRoutes } from "../features/identity/email-codes";
import { mfaRoutes } from "../features/identity/mfa";
import { authRoutes } from "../features/identity/routes";
import { importRoutes } from "../features/imports";
import { integrationRoutes } from "../features/integrations";
import { leadRoutes } from "../features/leads";
import { memberTransferRoutes } from "../features/member-transfer";
import { memberPrivacyRoutes } from "../features/member-privacy";
import { memberRoutes } from "../features/members";
import { membershipRoutes } from "../features/memberships";
import { invitationRoutes } from "../features/invitations";
import { onlinePaymentRoutes } from "../features/online-payments";
import { operationRoutes } from "../features/operations";
import { approvalRoutes } from "../features/approvals";
import { organizationRoutes } from "../features/organization";
import { portalRoutes } from "../features/portal";
import { privacyRoutes } from "../features/privacy";
import { reportRoutes } from "../features/reports";
import type { Route } from "./context";
import { withPageIncludes } from "./page-includes";
import { workspaceRoutes } from "./workspaces";

const featureRoutes: readonly Route[] = [
  ...authRoutes,
  ...mfaRoutes,
  ...emailCodeRoutes,
  ...accountRoutes,
  ...organizationRoutes,
  ...approvalRoutes,
  ...invitationRoutes,
  ...billingRoutes,
  ...biometricRoutes,
  ...biometricPunchRoutes,
  ...adminRoutes,
  ...catalogRoutes,
  ...classRoutes,
  ...memberRoutes,
  ...memberPrivacyRoutes,
  ...leadRoutes,
  ...membershipRoutes,
  ...memberTransferRoutes,
  ...operationRoutes,
  ...portalRoutes,
  ...privacyRoutes,
  ...reportRoutes,
  ...importRoutes,
  ...integrationRoutes,
  ...onlinePaymentRoutes,
  ...frontDeskRoutes,
  ...complaintRoutes,
  ...backOfficeRoutes,
  ...renewalRoutes,
  ...alertRoutes,
  ...apiKeyRoutes,
  {
    method: "GET",
    path: "/health",
    access: "public",
    async handler({ db }) {
      const schema = await schemaState(db);
      return { status: "ok", database: "connected", schema, timestampUtc: new Date().toISOString() };
    },
  },
];

/** Feature operations, the page reads among them able to `include` more, plus the one read composed for Enroll and pay. */
export const routes: readonly Route[] = [...withPageIncludes(featureRoutes), ...workspaceRoutes(featureRoutes)];
