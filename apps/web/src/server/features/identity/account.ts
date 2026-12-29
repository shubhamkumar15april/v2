import type { Context, Route } from "../../api/context";
import { etag, identify, matchVersion } from "../../api/context";
import { json, queryKeys, string } from "../../api/input";
import { conflict, missing } from "../../domain/problem";
import { audit } from "../../services/audit";
import { liveAssignments } from "../../services/assignments";
import { usesAssignments } from "../../domain/permissions";
import { accessRole } from "@/shared/lib/permissions";
import { toldAbout } from "../../services/account-notices";
import { emailCodesOn } from "./email-codes";
import { mfaStatus } from "./mfa";
import { endSession } from "../../services/sessions";

const accountActivity = ["auth.signed_in", "auth.sign_in_failed", "auth.step_up_failed", ...toldAbout];

/** Everything My Account shows: the person, how they sign in, what they hold and where they are signed in. */
async function readAccount(context: Context) {
  queryKeys(context, []);
  const session = identify(context);
  const user = await context.db.one<{
    displayName: string;
    email: string;
    version: number;
    lastLoginAt: Date | null;
    emailVerifiedAt: string | null;
  }>(
    // Read through the row, so that a database without the newest column still answers.
    `SELECT display_name AS "displayName",email,version,last_login_at AS "lastLoginAt",
       (to_jsonb(u)->>'email_verified_at')::timestamptz AS "emailVerifiedAt" FROM forge.users u WHERE id=$1`,
    [session.userId],
  );
  if (!user) missing("Account not found.");
  const sessions = await context.db.rows(
    `SELECT id,id=$2 AS current,created_at AS "createdAt",last_seen_at AS "lastSeenAt",client_summary AS "clientSummary"
     FROM forge.sessions WHERE user_id=$1 AND revoked_at IS NULL AND least(idle_expires_at,absolute_expires_at)>now()
     ORDER BY id=$2 DESC,last_seen_at DESC LIMIT 50`,
    [session.userId, session.id],
  );
  const held =
    usesAssignments() && session.organization
      ? await liveAssignments(context, session.organization.id, session.userId)
      : [{ role: session.role, branchId: session.branchId }];
  const names = await context.db.rows<{ id: string; name: string }>(
    "SELECT id,name FROM forge.branches WHERE id=ANY($1::text[])",
    [held.flatMap((have) => have.branchId ?? [])],
  );
  // Their own doing and what was done to their account, so that they can tell when it was not them.
  const activity = await context.db.rows(
    `SELECT id,action,occurred_at AS "occurredAt",ip_address AS "ipAddress",metadata->>'method' AS method,
       (metadata->>'locked')::boolean IS TRUE AS locked,actor_user_id=$1 AS "byMe"
     FROM forge.audit_events WHERE entity_type='user' AND entity_id=$1 AND action=ANY($2::text[])
     ORDER BY occurred_at DESC,id DESC LIMIT 15`,
    [session.userId, accountActivity],
  );
  etag(context, user.version);
  return {
    ...user,
    activity: activity.map((row) => ({ ...row, byMe: row.byMe === true })),
    twoStepRequired: session.twoStepRequired === true,
    emailCodes: emailCodesOn(),
    mfa: (await mfaStatus(context, session.userId)) ?? null,
    roles: held.map(({ role, branchId }) => ({
      role,
      roleName: accessRole(role).name,
      branchName: branchId && (names.find((branch) => branch.id === branchId)?.name ?? null),
    })),
    sessions,
  };
}

async function updateAccount(context: Context) {
  const session = identify(context);
  const displayName = string((await json(context)).displayName, "displayName");
  return context.db.transaction(async () => {
    const row = await context.db.one<{ version: number }>("SELECT version FROM forge.users WHERE id=$1 FOR UPDATE", [
      session.userId,
    ]);
    if (!row) missing("Account not found.");
    matchVersion(context, row.version);
    await context.db.rows("UPDATE forge.users SET display_name=$2,version=version+1 WHERE id=$1", [
      session.userId,
      displayName,
    ]);
    await audit(context, "user.profile_changed", "user", session.userId);
    etag(context, row.version + 1);
    return { displayName, version: row.version + 1 };
  });
}

async function endOwnSession(context: Context) {
  const session = identify(context);
  if (context.params.id === session.id) conflict("Use Sign out to end the session you are using.");
  return context.db.transaction(async () => {
    const sessionId = context.params.id ?? "";
    if (!(await endSession(context, sessionId, session.userId, "user_revoked"))) missing("Session not found.");
    await audit(context, "session.revoked", "session", sessionId.slice(0, 8), { targetUserId: session.userId });
    return { revoked: true };
  });
}

export const accountRoutes: Route[] = [
  { method: "GET", path: "/me/account", access: "session", handler: readAccount },
  { method: "PATCH", path: "/me/account", access: "session", handler: updateAccount },
  { method: "POST", path: "/me/sessions/{id}/revoke", access: "session", handler: endOwnSession },
];
