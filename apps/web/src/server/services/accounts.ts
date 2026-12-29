import type { Context } from "../api/context";
import type { Role } from "../domain/access";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";

interface NewAccount {
  id: string;
  authUserId: string | null;
  email: string;
  displayName: string;
  role: Role;
  mustChangePassword: boolean;
  /** The person proved they read this address, by a code sent to it. */
  emailVerifiedAt?: Date;
  memberId?: string | null;
  trainerId?: string | null;
  createdAt?: Date;
}

/** Writes a new account row: the first owner, one made by staff, or an accepted invitation. In .NET: InsertUserAsync. */
export async function insertAccount(context: Pick<Context, "db">, account: NewAccount): Promise<void> {
  await insert(context.db, "users", {
    id: account.id,
    auth_user_id: account.authUserId,
    email: account.email,
    display_name: account.displayName,
    role: account.role,
    status: "active",
    must_change_password: account.mustChangePassword,
    failed_login_count: 0,
    security_stamp: id("sec"),
    ...(account.emailVerifiedAt && { email_verified_at: account.emailVerifiedAt }),
    member_id: account.memberId ?? null,
    trainer_id: account.trainerId ?? null,
    version: 1,
    created_at: account.createdAt ?? new Date(),
  });
}
