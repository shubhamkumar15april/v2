import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { identify, type Context, type Route } from "../../api/context";
import { management } from "../../domain/access";
import type { Data } from "../../api/input";
import { json, string } from "../../api/input";
import { conflict, forbidden, invalid, missing, Problem } from "../../api/problem";
import { hash, id, safeEqual, secret } from "../../platform/crypto";
import { authClient, passwordClient } from "../../platform/supabase-auth";
import { audit } from "../../services/audit";
import { badLogin, providerPassword, throttle } from "./credentials";
import { issue, type User } from "./session";

const base32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function encodeBase32(bytes: Buffer): string {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return (
    bits
      .match(/.{1,5}/g)
      ?.map((value) => base32[parseInt(value.padEnd(5, "0"), 2)])
      .join("") ?? ""
  );
}

function mfaKey(keyId: string): Buffer {
  if (keyId === "app") return Buffer.from(secret(), "base64url");
  const ring: Record<string, string> = JSON.parse(process.env.FORGE_MFA_KEYS ?? "{}");
  const raw = Object.hasOwn(ring, keyId) ? ring[keyId] : undefined;
  if (!raw || Buffer.from(raw, "base64url").length !== 32) throw new Error("Forge MFA key is not available");
  return Buffer.from(raw, "base64url");
}

function protectMfa(value: string, userId: string): string {
  const keyId = process.env.FORGE_MFA_KEY_ID ?? "app";
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(keyId)) throw new Error("Invalid FORGE_MFA_KEY_ID");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", mfaKey(keyId), nonce);
  cipher.setAAD(Buffer.from(`forge-mfa:${userId}`));
  const encrypted = Buffer.concat([cipher.update(value, "ascii"), cipher.final()]);
  return `${keyId}.${Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url")}`;
}

function checkTotp(envelope: string, userId: string, input: unknown): { ok: boolean; matchedStep: number | null } {
  if (typeof input !== "string" || !/^\d{6}$/.test(input.trim())) return { ok: false, matchedStep: null };
  const [keyId, payload] = envelope.split(".");
  const encrypted = Buffer.from(payload ?? envelope, "base64url");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    mfaKey(payload ? (keyId ?? "app") : "app"),
    encrypted.subarray(0, 12),
  );
  decipher.setAAD(Buffer.from(`forge-mfa:${userId}`));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  const raw = decipher.update(encrypted.subarray(28), undefined, "ascii") + decipher.final("ascii");
  const bits = Array.from(raw, (character) => base32.indexOf(character).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((value) => parseInt(value, 2)));
  const step = Math.floor(Date.now() / 30_000);
  for (const offset of [-1, 0, 1]) {
    const candidateStep = step + offset;
    const message = Buffer.alloc(8);
    message.writeBigUInt64BE(BigInt(candidateStep));
    const mac = createHmac("sha1", key).update(message).digest();
    const code = (mac.readUInt32BE(mac.readUInt8(mac.length - 1) & 15) & 0x7fff_ffff) % 1_000_000;
    if (safeEqual(String(code).padStart(6, "0"), input.trim())) {
      return { ok: true, matchedStep: candidateStep };
    }
  }
  return { ok: false, matchedStep: null };
}

async function setupMfa(context: Context) {
  const session = identify(context);
  return context.db.transaction(async () => {
    const user = await context.db.one<User>("SELECT * FROM forge.users WHERE id=$1 FOR UPDATE", [session.userId]);
    if (!user) missing();
    if (user.mfa_enabled) conflict("MFA is already enabled on this account.");
    const raw = encodeBase32(randomBytes(20));
    await context.db.rows(
      `
      INSERT INTO forge.mfa_credentials (id,user_id,secret_base32,created_at)
      VALUES ($1,$2,$3,now()) ON CONFLICT(user_id) DO UPDATE
        SET secret_base32=excluded.secret_base32,created_at=excluded.created_at,verified_at=NULL
    `,
      [id("mfa"), user.id, protectMfa(raw, user.id)],
    );
    return {
      secretBase32: raw,
      otpauthUri: `otpauth://totp/Forge:${encodeURIComponent(user.email)}?secret=${raw}&issuer=Forge&digits=6&period=30`,
    };
  });
}

async function verifyMfa(context: Context) {
  const session = identify(context);
  await throttle(context, "mfa-verify", session.userId, 10, "global");
  const { code } = await json(context);
  return context.db.transaction(async () => {
    const account = await context.db.one<User>("SELECT * FROM forge.users WHERE id=$1 FOR UPDATE", [session.userId]);
    if (!account) missing();
    if (account.mfa_enabled) conflict("MFA is already enabled on this account.");
    const credential = await context.db.one<{ secret_base32: string }>(
      "SELECT secret_base32 FROM forge.mfa_credentials WHERE user_id=$1 AND verified_at IS NULL FOR UPDATE",
      [account.id],
    );
    if (!credential || !checkTotp(credential.secret_base32, account.id, code).ok) invalid("Invalid MFA code.");
    await context.db.rows("UPDATE forge.mfa_credentials SET verified_at=now() WHERE user_id=$1", [account.id]);
    await context.db.rows("UPDATE forge.users SET mfa_enabled=true,version=version+1 WHERE id=$1", [account.id]);
    await context.db.rows(
      "UPDATE forge.sessions SET revoked_at=now(),revoke_reason='mfa_enabled_rotation' WHERE user_id=$1 AND revoked_at IS NULL",
      [account.id],
    );
    const recoveryCodes = Array.from({ length: 8 }, () =>
      randomBytes(10)
        .toString("hex")
        .toUpperCase()
        .match(/.{1,5}/g)!
        .join("-"),
    );
    await context.db.rows(
      `
      INSERT INTO forge.mfa_recovery_codes (id,user_id,code_hash,created_at)
      SELECT data.id,$1,data.code,now() FROM unnest($2::text[],$3::text[]) AS data(id,code)
    `,
      [account.id, recoveryCodes.map(() => id("mfarc")), recoveryCodes.map(hash)],
    );
    await audit(context, "auth.mfa_enabled", "user", account.id);
    const issued = await issue(context, account, session.authSessionId, session.branchId);
    return { enabled: true, recoveryCodes, csrfToken: issued.csrfToken, expiresAt: issued.expiresAt };
  });
}

async function completeChallenge(context: Context) {
  const body = await json(context);
  const challengeToken = hash(string(body.challengeToken, "challengeToken", 120));
  const challengeAttempts = await throttle(context, "mfa-challenge", challengeToken, 5, "global");
  await throttle(context, "auth");
  const provider = await authClient(context).getClaims();
  if (provider.error || !provider.data) badLogin();
  const claims = provider.data.claims;
  if (typeof claims.session_id !== "string") badLogin();
  return context.db.transaction(async () => {
    const account = await context.db.one<User & { challenge_id: string; secret_base32: string }>(
      `
      SELECT u.*, c.id AS challenge_id, mc.secret_base32 FROM forge.users u
      JOIN forge.mfa_challenges c ON c.user_id=u.id JOIN forge.mfa_credentials mc ON mc.user_id=u.id
      WHERE c.token_hash=$1 AND c.auth_session_id=$2 AND u.auth_user_id=$3 AND u.status='active'
        AND u.mfa_enabled AND NOT u.auth_change_pending AND mc.verified_at IS NOT NULL
        AND c.consumed_at IS NULL AND c.expires_at > now() FOR UPDATE OF u, c, mc
    `,
      [challengeToken, claims.session_id, claims.sub],
    );
    if (!account) badLogin();
    const recovery = typeof body.recoveryCode === "string" && body.recoveryCode.trim();
    let matchedStep: number | null = null;
    if (recovery) {
      const consumed = await context.db.one(
        `
        UPDATE forge.mfa_recovery_codes SET used_at=now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id
      `,
        [account.id, hash(recovery.toUpperCase())],
      );
      if (!consumed) {
        if (challengeAttempts >= 5)
          await context.db.rows("UPDATE forge.mfa_challenges SET consumed_at=now() WHERE id=$1", [
            account.challenge_id,
          ]);
        badLogin();
      }
    } else {
      const totp = checkTotp(account.secret_base32, account.id, body.code);
      if (!totp.ok || totp.matchedStep === null) {
        if (challengeAttempts >= 5)
          await context.db.rows("UPDATE forge.mfa_challenges SET consumed_at=now() WHERE id=$1", [
            account.challenge_id,
          ]);
        badLogin();
      }
      const replayed = await context.db.one<{ id: string }>(
        `
        SELECT id FROM forge.audit_events
        WHERE entity_type='user' AND entity_id=$1 AND action='auth.mfa_verified'
          AND occurred_at > now() - interval '120 seconds'
          AND (metadata->>'totpStep') ~ '^[0-9]+$'
          AND (metadata->>'totpStep')::bigint >= $2
        LIMIT 1
      `,
        [account.id, totp.matchedStep],
      );
      if (replayed) badLogin();
      matchedStep = totp.matchedStep;
    }
    await context.db.rows("UPDATE forge.mfa_challenges SET consumed_at=now() WHERE id=$1", [account.challenge_id]);
    await context.db.rows("UPDATE forge.users SET last_login_at=now() WHERE id=$1", [account.id]);
    const issued = await issue(context, account, claims.session_id as string);
    const branch = await context.db.one<{ branch_id: string }>(
      "SELECT branch_id FROM forge.user_branches WHERE user_id=$1 ORDER BY branch_id LIMIT 1",
      [account.id],
    );
    if (branch) {
      await audit(
        context,
        recovery ? "auth.mfa_recovery_used" : "auth.mfa_verified",
        "user",
        account.id,
        matchedStep !== null ? { totpStep: String(matchedStep) } : {},
        { userId: account.id, role: account.role, branchId: branch.branch_id },
      );
    }
    return issued;
  });
}

/** Step-up credentials never take part in idempotency fingerprints or logs. */
const stepUpFields = ["currentPassword", "totpCode", "mfaCode", "recoveryCode"];
export function withoutStepUpSecrets(input: Data): Data {
  return Object.fromEntries(Object.entries(input).filter(([key]) => !stepUpFields.includes(key)));
}

export async function verifyOwnerStepUp(context: Context, input: Data, scopeAction: string): Promise<void> {
  const actor = identify(context);
  if (actor.role !== "owner") {
    forbidden("Owner privileges and step-up verification are required.");
  }
  await throttle(context, "owner-stepup", actor.userId, 10, "global");
  const currentPassword = input.currentPassword;
  if (
    typeof currentPassword !== "string" ||
    !currentPassword.length ||
    currentPassword.length > 256 ||
    currentPassword.includes("\0")
  ) {
    throw new Problem(403, "step-up-required", "Enter your current Owner password to authorize this sensitive action.");
  }
  const credentialCheck = passwordClient();
  let authRes: Awaited<ReturnType<typeof credentialCheck.signInWithPassword>>;
  try {
    authRes = await credentialCheck.signInWithPassword({
      email: actor.email,
      password: providerPassword(currentPassword),
    });
  } catch {
    throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
  } finally {
    await credentialCheck.signOut({ scope: "local" }).catch(() => undefined);
  }
  if (authRes.error) {
    if (authRes.error.status && authRes.error.status >= 500) {
      throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
    }
    throw new Problem(403, "invalid-credentials", "Owner password verification failed.");
  }
  if (authRes.data.user?.id !== actor.authUserId) {
    throw new Problem(403, "invalid-credentials", "Owner password verification failed.");
  }

  await context.db.transaction(async () => {
    const account = await context.db.one<{ id: string; mfa_enabled: boolean }>(
      "SELECT id, mfa_enabled FROM forge.users WHERE id=$1 FOR UPDATE",
      [actor.userId],
    );
    if (!account) {
      throw new Problem(401, "unauthenticated", "Sign in to continue.");
    }
    let matchedStep: number | null = null;
    let recoveryUsed = false;
    if (account.mfa_enabled) {
      const recovery = typeof input.recoveryCode === "string" ? input.recoveryCode.trim() : "";
      const totpInput =
        typeof input.totpCode === "string"
          ? input.totpCode.trim()
          : typeof input.mfaCode === "string"
            ? input.mfaCode.trim()
            : "";
      if (!recovery && !totpInput) {
        throw new Problem(
          403,
          "mfa-step-up-required",
          "Enter your 6-digit authenticator code (or a recovery code) to authorize this action.",
        );
      }
      if (recovery) {
        const consumed = await context.db.one(
          "UPDATE forge.mfa_recovery_codes SET used_at=now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id",
          [actor.userId, hash(recovery.toUpperCase())],
        );
        if (!consumed) {
          throw new Problem(403, "invalid-credentials", "Invalid MFA recovery code.");
        }
        recoveryUsed = true;
      } else {
        const credential = await context.db.one<{ secret_base32: string }>(
          "SELECT secret_base32 FROM forge.mfa_credentials WHERE user_id=$1 AND verified_at IS NOT NULL FOR UPDATE",
          [actor.userId],
        );
        const totp = credential
          ? checkTotp(credential.secret_base32, actor.userId, totpInput)
          : { ok: false, matchedStep: null };
        if (!totp.ok || totp.matchedStep === null) {
          throw new Problem(403, "invalid-credentials", "Invalid authenticator code.");
        }
        const replayed = await context.db.one<{ id: string }>(
          `
          SELECT id FROM forge.audit_events
          WHERE entity_type='user' AND entity_id=$1 AND action='auth.mfa_verified'
            AND occurred_at > now() - interval '120 seconds'
            AND (metadata->>'totpStep') ~ '^[0-9]+$'
            AND (metadata->>'totpStep')::bigint >= $2
          LIMIT 1
        `,
          [actor.userId, totp.matchedStep],
        );
        if (replayed) {
          throw new Problem(403, "invalid-credentials", "Wait for the next 30-second authenticator code and retry.");
        }
        matchedStep = totp.matchedStep;
      }
      await audit(
        context,
        recoveryUsed ? "auth.mfa_recovery_used" : "auth.mfa_verified",
        "user",
        actor.userId,
        matchedStep !== null ? { totpStep: String(matchedStep) } : {},
      );
    }
    await audit(context, "auth.step_up_verified", "user", actor.userId, { scopeAction });
  });
}

async function resetMfa(context: Context) {
  const actor = identify(context);
  const input = await json(context);
  await verifyOwnerStepUp(context, input, "user.mfa_reset");
  return context.db.transaction(async () => {
    const target = await context.db.one<User>(
      `
      SELECT u.* FROM forge.users u JOIN forge.user_branches b ON b.user_id=u.id
      WHERE u.id=$1 AND b.branch_id=$2 FOR UPDATE OF u
    `,
      [context.params.id, actor.branchId],
    );
    if (!target) missing("User not found.");
    if (target.id === actor.userId) forbidden("Ask another Owner to reset your MFA.");
    await context.db.rows("UPDATE forge.users SET mfa_enabled=false,version=version+1 WHERE id=$1", [target.id]);
    await context.db.rows("DELETE FROM forge.mfa_credentials WHERE user_id=$1", [target.id]);
    await context.db.rows("DELETE FROM forge.mfa_recovery_codes WHERE user_id=$1", [target.id]);
    await context.db.rows(
      "UPDATE forge.mfa_challenges SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL",
      [target.id],
    );
    await context.db.rows(
      "UPDATE forge.sessions SET revoked_at=now(),revoke_reason='mfa_reset' WHERE user_id=$1 AND revoked_at IS NULL",
      [target.id],
    );
    await audit(context, "auth.mfa_reset", "user", target.id);
    return { reset: true };
  });
}

export const mfaRoutes: Route[] = [
  {
    method: "GET",
    path: "/auth/mfa/status",
    access: "session",
    async handler(context) {
      const s = identify(context);
      return context.db.one(
        `
      SELECT u.mfa_enabled AS "mfaEnabled", c.verified_at AS "verifiedAt",
        (SELECT count(*)::int FROM forge.mfa_recovery_codes r WHERE r.user_id=u.id AND used_at IS NULL) AS "remainingRecoveryCodes"
      FROM forge.users u LEFT JOIN forge.mfa_credentials c ON c.user_id=u.id WHERE u.id=$1
    `,
        [s.userId],
      );
    },
  },
  { method: "POST", path: "/auth/mfa/setup", access: management, handler: setupMfa },
  { method: "POST", path: "/auth/mfa/verify", access: management, handler: verifyMfa },
  { method: "POST", path: "/auth/mfa/challenge", access: "public", handler: completeChallenge },
  { method: "POST", path: "/users/{id}/mfa-reset", access: ["owner"], handler: resetMfa },
];
