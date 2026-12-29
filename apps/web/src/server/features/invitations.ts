import { management, type Role } from "../domain/access";
import { managesAssignments } from "../domain/permissions";
import { conflict, invalid, missing, Problem } from "../domain/problem";
import { created, identify, type Context, type Route } from "../api/context";
import { choice, json, limit, queryKeys, string, type Data } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { assignPermission, branchesWhere, needAssign, reachOf } from "../services/authority";
import { assignmentsReady } from "../services/assignments";
import { askApproval, ownerNeedsApproval } from "../services/approvals";
import { actorAt, audit } from "../services/audit";
import { hash, id, token } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { authAdmin, passwordClient } from "../platform/supabase-auth";
import { accessRole } from "@/shared/lib/permissions";
import {
  attemptsToday,
  invitationIdentity,
  normalizedEmail,
  provisionAccount,
  providerPassword,
  providerUnavailable,
  recordFailedLogin,
  throttle,
  unclaimedIdentity,
  validatePassword,
} from "./identity/credentials";
import { badCode, codeOf, emailCodesOn, sendProof } from "./identity/email-codes";
import { verifyStepUp } from "./identity/mfa";
import { emailNow } from "./integrations";
import {
  giveRole,
  givenRoles,
  holdsRoleSql,
  needAskerMay,
  needAssignments,
  organizationId,
  placeOf,
  type GivenRole,
} from "./organization";
import { insertAccount } from "../services/accounts";

const validDays = 7;

/** However many codes and invitations there are, an address is tried this often a day. */
const codeChecksADay = 20;

interface InvitationRow {
  id: string;
  email: string;
  displayName: string;
  role: GivenRole;
  branchId: string | null;
  branchName: string | null;
  status: "open" | "accepted" | "revoked" | "expired";
  createdAt: string;
  expiresAt: string;
  createdByName: string | null;
}

const invitationSql = `SELECT i.id,i.email,i.display_name AS "displayName",i.role_key AS role,i.branch_id AS "branchId",
    b.name AS "branchName",i.created_at AS "createdAt",i.expires_at AS "expiresAt",c.display_name AS "createdByName",
    CASE WHEN i.accepted_at IS NOT NULL THEN 'accepted' WHEN i.revoked_at IS NOT NULL THEN 'revoked'
      WHEN i.expires_at<=now() THEN 'expired' ELSE 'open' END AS status
  FROM forge.invitations i LEFT JOIN forge.branches b ON b.id=i.branch_id LEFT JOIN forge.users c ON c.id=i.created_by
  WHERE i.organization_id=$1`;

type Reach = Awaited<ReturnType<typeof reachOf>>;
const present = (reach: Reach, row: InvitationRow) => ({
  ...row,
  roleName: accessRole(row.role).name,
  canRevoke: managesAssignments() && row.status === "open" && reach(assignPermission(row.role), row.branchId),
});

async function listInvitations(context: Context) {
  queryKeys(context, ["status", "limit", "cursor"]);
  const status = choice(context.query.get("status") ?? "all", "status", ["all", "open"]);
  const reach = await reachOf(context);
  const pageSize = limit(context);
  const filter = JSON.stringify(["invitations", status]);
  const cursor = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<InvitationRow>(
    `${invitationSql} AND (i.branch_id IS NULL OR i.branch_id=ANY($2::text[]))
       AND (NOT $3::bool OR (i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()))
       AND ($4::timestamptz IS NULL OR (i.created_at,i.id) < ($4::timestamptz,$5::text))
     ORDER BY i.created_at DESC,i.id DESC LIMIT $6`,
    [
      organizationId(context),
      await branchesWhere(context, "roles.read", reach),
      status === "open",
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      pageSize + 1,
    ],
  );
  const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ createdAt: row.createdAt, id: row.id }));
  return { ...page, items: page.items.map((row) => present(reach, row)) };
}

async function invite(context: Context) {
  await needAssignments(context);
  const session = identify(context);
  await throttle(context, "invite", session.userId, 10, "global");
  const body = await json(context);
  const email = normalizedEmail(body.email);
  const displayName = string(body.displayName, "displayName");
  const role = choice(body.role, "role", givenRoles);
  const branchId = await placeOf(context, role, body.branchId);
  await needAssign(context, role, [branchId]);
  await verifyStepUp(context, body, "invitation.create");
  const asked: AskedInvitation = { email, displayName, role, branchId };
  if (await ownerNeedsApproval(context, role)) {
    const approval = await context.db.transaction(async () => {
      await needOpen(context, asked);
      return askApproval(context, {
        kind: "owner",
        branchId: null,
        about: `${accessRole(role).name}, by invitation`,
        payload: { ...asked },
      });
    });
    return context.respond({ approval }, 202);
  }
  const { raw, invitation } = await context.db.transaction(() => writeInvitation(context, asked, session.userId));
  const emailed = await sendInvitation(context, invitation, raw, session.displayName);
  // The token leaves the server this once; the database keeps only its hash.
  return created(context, `/invitations/${invitation.id}`, { invitation, token: raw, emailed });
}

interface AskedInvitation {
  email: string;
  displayName: string;
  role: GivenRole;
  branchId: string | null;
}

/** Refuses an address that has the role or an open invitation to it, and withdraws an expired one. */
async function needOpen(context: Context, { email, role, branchId }: AskedInvitation) {
  const organization = organizationId(context);
  await context.db.rows("SELECT pg_advisory_xact_lock(hashtext($1))", [`invitation:${organization}:${email}`]);
  const holder = await context.db.one<{ id: string }>("SELECT id FROM forge.users WHERE lower(email)=$1", [email]);
  if (holder && (await context.db.one(holdsRoleSql, [organization, holder.id, role, branchId])))
    conflict("This person already has that role there.", "already-assigned");
  const waiting = await context.db.one<{ expired: boolean; id: string }>(
    `SELECT id,expires_at<=now() AS expired FROM forge.invitations WHERE organization_id=$1 AND lower(email)=$2
         AND role_key=$3 AND coalesce(branch_id,'')=coalesce($4,'') AND accepted_at IS NULL AND revoked_at IS NULL FOR UPDATE`,
    [organization, email, role, branchId],
  );
  if (waiting && !waiting.expired)
    conflict("An invitation for this is already open. Withdraw it to send a new one.", "already-invited");
  if (waiting) await context.db.rows("UPDATE forge.invitations SET revoked_at=now() WHERE id=$1", [waiting.id]);
}

/** Saves an invitation in the name of `by`, whose right to give the role it keeps depending on. */
async function writeInvitation(context: Context, asked: AskedInvitation, by: string) {
  const { email, displayName, role, branchId } = asked;
  const organization = organizationId(context);
  const raw = token();
  const invitationId = id("inv");
  await needOpen(context, asked);
  await insert(context.db, "invitations", {
    id: invitationId,
    organization_id: organization,
    branch_id: branchId,
    role_key: role,
    email,
    display_name: displayName,
    token_hash: hash(raw),
    created_by: by,
    expires_at: new Date(Date.now() + validDays * 86_400_000),
  });
  const about = { role, branchId };
  await audit(context, "invitation.created", "invitation", invitationId, about, actorAt(context, branchId));
  const row = await context.db.one<InvitationRow>(`${invitationSql} AND i.id=$2`, [organization, invitationId]);
  return { raw, invitation: present(await reachOf(context), row!) };
}

async function sendInvitation(
  context: Context,
  invitation: ReturnType<typeof present>,
  raw: string,
  invitedBy: string | null,
): Promise<boolean> {
  const session = identify(context);
  // The address the browser is on, which the CSRF check has just compared with this server's own.
  const origin = context.request.headers.get("origin") ?? context.request.nextUrl.origin;
  return emailNow(context, invitation.branchId ?? session.branchId, {
    recipient: invitation.email,
    templateKey: "staff_invitation",
    payload: {
      displayName: invitation.displayName,
      organizationName: session.organization?.name ?? session.branchName,
      roleName: invitation.roleName,
      branchName: invitation.branchName,
      invitedBy: invitedBy ?? session.displayName,
      expiresAt: invitation.expiresAt,
      // After the #, so the secret is never sent to a server or kept in its logs.
      link: `${origin}/invitation#${raw}`,
    },
  });
}

/** An approved invitation (features/approvals.ts). The approver gets the link once, to pass on if it was not emailed. */
export async function invitationApproved(context: Context, payload: Data, askedBy: string) {
  const asked = payload as unknown as AskedInvitation;
  await needAskerMay(context, askedBy, asked.role, asked.branchId);
  const { raw, invitation } = await writeInvitation(context, asked, askedBy);
  return async () => {
    const emailed = await sendInvitation(context, invitation, raw, invitation.createdByName);
    return { invitation, token: raw, emailed };
  };
}

async function withdraw(context: Context) {
  await needAssignments(context);
  const reach = await reachOf(context);
  return context.db.transaction(async () => {
    const row = await context.db.one<InvitationRow>(`${invitationSql} AND i.id=$2 FOR UPDATE OF i`, [
      organizationId(context),
      context.params.id,
    ]);
    if (!row || (row.branchId !== null && !reach("roles.read", row.branchId))) missing("Invitation not found.");
    await needAssign(context, row.role, [row.branchId]);
    if (row.status !== "open" && row.status !== "expired") conflict("This invitation is no longer open.");
    await context.db.rows("UPDATE forge.invitations SET revoked_at=now() WHERE id=$1", [row.id]);
    const about = { role: row.role, branchId: row.branchId };
    await audit(context, "invitation.revoked", "invitation", row.id, about, actorAt(context, row.branchId));
    return { revoked: true };
  });
}

interface OpenInvitation {
  id: string;
  organizationId: string;
  organizationName: string;
  branchId: string | null;
  branchName: string | null;
  role: GivenRole;
  email: string;
  displayName: string;
  createdBy: string;
  expiresAt: string;
  userId: string | null;
}

const closedInvitation = () =>
  new Problem(404, "invitation-invalid", "This invitation is no longer valid. Ask for a new one.");

/** One answer for every link that does not work: unknown, used, withdrawn, expired, or from somebody who left. */
async function openInvitation(context: Context, raw: unknown, lock = false): Promise<OpenInvitation> {
  if (typeof raw !== "string" || !/^[\w-]{43}$/.test(raw)) throw closedInvitation();
  if (!managesAssignments() || !(await assignmentsReady(context))) throw closedInvitation();
  const row = await context.db.one<OpenInvitation & { inviterRole: Role | null }>(
    `SELECT i.id,i.organization_id AS "organizationId",o.name AS "organizationName",i.branch_id AS "branchId",
       b.name AS "branchName",i.role_key AS role,i.email,i.display_name AS "displayName",i.created_by AS "createdBy",
       i.expires_at AS "expiresAt",u.id AS "userId",c.role AS "inviterRole"
     FROM forge.invitations i JOIN forge.organizations o ON o.id=i.organization_id
     LEFT JOIN forge.branches b ON b.id=i.branch_id LEFT JOIN forge.users u ON lower(u.email)=lower(i.email)
     LEFT JOIN forge.users c ON c.id=i.created_by AND c.status='active'
     WHERE i.token_hash=$1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
     ${lock ? "FOR UPDATE OF i" : ""}`,
    [hash(raw)],
  );
  if (!row?.inviterRole) throw closedInvitation();
  // It is worth what its sender may still give.
  const reach = await reachOf(context, {
    userId: row.createdBy,
    role: row.inviterRole,
    organizationId: row.organizationId,
  });
  if (!reach(assignPermission(row.role), row.branchId)) throw closedInvitation();
  return row;
}

/** Without email codes nobody new can show that an address is theirs, so only people who have an account can join. */
function needJoinCodes(): void {
  if (!emailCodesOn())
    throw new Problem(
      503,
      "email-codes-off",
      "New people cannot join by invitation, because email codes are not set up. Ask for a login instead.",
    );
}

/**
 * The code goes to the invited address, never to the person who holds the link. The provider sends one only to a sign-in
 * it knows, so this makes one that nobody can use yet: nobody has its password, and Forge has no account for it.
 */
async function sendJoinCode(context: Context, email: string): Promise<void> {
  needJoinCodes();
  await throttle(context, "code-invitation", email, 3, "global");
  await provisionAccount(context, email, token(), invitationIdentity(email), { keepPassword: true });
  await sendProof(email);
}

/** Checks the emailed code, and only then gives the new sign-in the password its owner chose. */
async function proveAddress(context: Context, email: string, code: string, password: string): Promise<string> {
  await throttle(context, "code-check-invitation", email, 5, "global");
  if ((await attemptsToday(context, "code-check-invitation", email)) > codeChecksADay)
    throw new Problem(429, "rate-limit-exceeded", "Too many codes were tried for this address. Try again tomorrow.");
  const provider = passwordClient();
  const { data, error } = await provider.verifyOtp({ email, token: code, type: "email" });
  if (error && providerUnavailable(error)) {
    if (error.status === 429) throw new Problem(429, "rate-limit-exceeded", "Try again shortly.");
    throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
  }
  const authUserId = await unclaimedIdentity(context, email, invitationIdentity(email));
  if (error || !authUserId || data.user?.id !== authUserId) throw badCode();
  // The code also opened a session at the provider, which nobody needs.
  await provider.signOut({ scope: "local" }).catch(() => undefined);
  const saved = await authAdmin().updateUserById(authUserId, { password: providerPassword(password) });
  if (saved.error?.status === 422) invalid("Supabase rejected the email or password.");
  if (saved.error) throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
  return authUserId;
}

async function lookup(context: Context) {
  await throttle(context, "invitation", "", 10, "ip");
  const { token: raw, sendCode } = await json(context);
  if (sendCode != null && typeof sendCode !== "boolean") invalid("sendCode must be true or false.");
  const row = await openInvitation(context, raw);
  if (sendCode && !row.userId) await sendJoinCode(context, row.email.toLowerCase());
  return {
    organizationName: row.organizationName,
    branchName: row.branchName,
    role: row.role,
    roleName: accessRole(row.role).name,
    email: row.email,
    displayName: row.displayName,
    expiresAt: row.expiresAt,
    // Only the holder of the link learns this, about the address it was made for: which password to ask for.
    hasAccount: row.userId !== null,
    emailCodes: emailCodesOn(),
  };
}

/** Somebody who has an account already joins with its password, which counts wrong answers like a sign-in does. */
async function confirmAccount(context: Context, userId: string, email: string, raw: unknown): Promise<void> {
  const refuse = () => new Problem(401, "invalid-credentials", "That is not the password of this account.");
  if (typeof raw !== "string" || !raw.length || raw.length > 256) invalid("Enter a valid password.");
  const account = await context.db.one<{ auth_user_id: string }>(
    `SELECT auth_user_id FROM forge.users WHERE id=$1 AND status='active' AND NOT auth_change_pending
       AND (locked_until IS NULL OR locked_until<=now())`,
    [userId],
  );
  if (!account) throw refuse();
  const check = passwordClient();
  const { data, error } = await check.signInWithPassword({ email, password: providerPassword(raw) });
  if (error && providerUnavailable(error))
    throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
  if (error || data.user?.id !== account.auth_user_id) {
    await recordFailedLogin(context, userId);
    throw refuse();
  }
  await check.signOut({ scope: "local" }).catch(() => undefined);
}

async function accept(context: Context) {
  await throttle(context, "invitation", "", 10, "ip");
  const body = await json(context);
  const invitation = await openInvitation(context, body.token);
  const email = invitation.email.toLowerCase();
  await throttle(context, "invitation-accept", invitation.id, 10, "global");
  let authUserId: string | null = null;
  let displayName = invitation.displayName;
  if (invitation.userId) await confirmAccount(context, invitation.userId, email, body.password);
  else {
    needJoinCodes();
    // Everything else first, so that a password that is too short does not cost a new email.
    displayName = string(body.displayName ?? invitation.displayName, "displayName");
    const password = validatePassword(body.password, email, displayName);
    authUserId = await proveAddress(context, email, codeOf(body), password);
  }
  return context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext($1))", [`account:${email}`]);
    const current = await openInvitation(context, body.token, true);
    if (current.userId !== invitation.userId) conflict("This invitation changed. Open the link again.");
    const userId = current.userId ?? id("usr");
    if (!current.userId) {
      await insertAccount(context, {
        id: userId,
        authUserId,
        email,
        displayName,
        role: accessRole(current.role).legacy,
        mustChangePassword: false,
        emailVerifiedAt: new Date(),
      });
    }
    await giveRole(context, {
      organizationId: current.organizationId,
      userId,
      role: current.role,
      branchId: current.branchId,
      by: current.createdBy,
    });
    await context.db.rows("UPDATE forge.invitations SET accepted_at=now(),accepted_by=$2 WHERE id=$1", [
      current.id,
      userId,
    ]);
    const place = await context.db.one<{ branch_id: string }>(
      `SELECT ub.branch_id FROM forge.user_branches ub JOIN forge.branches b ON b.id=ub.branch_id
       WHERE ub.user_id=$1 AND b.organization_id=$2 ORDER BY (b.id=$3) DESC NULLS LAST,b.is_default DESC,b.id LIMIT 1`,
      [userId, current.organizationId, current.branchId],
    );
    if (place)
      await audit(
        context,
        "invitation.accepted",
        "invitation",
        current.id,
        { role: current.role, branchId: current.branchId, newAccount: !current.userId },
        { userId, role: accessRole(current.role).legacy, branchId: place.branch_id },
      );
    return { accepted: true, email };
  });
}

export const invitationRoutes: Route[] = [
  { method: "GET", path: "/invitations", access: management, handler: listInvitations },
  { method: "POST", path: "/invitations", access: management, handler: invite },
  { method: "POST", path: "/invitations/{id}/revoke", access: management, handler: withdraw },
  { method: "POST", path: "/auth/invitations/lookup", access: "public", handler: lookup },
  { method: "POST", path: "/auth/invitations/accept", access: "public", handler: accept },
];
