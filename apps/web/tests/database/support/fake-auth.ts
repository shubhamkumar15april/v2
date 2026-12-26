// Stands in for Supabase Auth (`@/server/platform/supabase-auth`), the one part of a request these tests do not run for
// real. It keeps accounts in memory and writes the auth.users row the schema refers to.
import { randomUUID } from "node:crypto";
import type { Context } from "@/server/api/context";
import type { TestDatabase } from "./test-database";

interface Account {
  id: string;
  email: string;
  password: string;
  app_metadata: Record<string, unknown>;
}

const cookie = "forge_auth";
const accounts = new Map<string, Account>();
let database: TestDatabase | null = null;

export function useAuthDatabase(value: TestDatabase): void {
  database = value;
  accounts.clear();
}

const refused = { data: { user: null, session: null }, error: { status: 400, message: "Invalid login credentials" } };

function verify(credentials: { email: string; password: string }) {
  const account = [...accounts.values()].find((a) => a.email === credentials.email);
  return account?.password === credentials.password ? account : null;
}

function claimsOf(value: string | undefined) {
  const [sub, sid] = value?.split("|") ?? [];
  return sub && sid && accounts.has(sub) ? { sub, session_id: sid } : null;
}

export function authClient(context: Context) {
  let current = context.request.cookies.get(cookie)?.value;
  return {
    async signInWithPassword(credentials: { email: string; password: string }) {
      const account = verify(credentials);
      if (!account) return refused;
      current = `${account.id}|${randomUUID()}`;
      context.cookie(cookie, current);
      return { data: { user: account, session: { access_token: current } }, error: null };
    },
    async getClaims() {
      const claims = claimsOf(current);
      return claims ? { data: { claims }, error: null } : { data: null, error: null };
    },
    async signOut() {
      return { error: null };
    },
  };
}

export function passwordClient() {
  return {
    async signInWithPassword(credentials: { email: string; password: string }) {
      const account = verify(credentials);
      return account ? { data: { user: account, session: {} }, error: null } : refused;
    },
    async signOut() {
      return { error: null };
    },
  };
}

export function authAdmin() {
  return {
    async createUser(input: { email: string; password: string; app_metadata: Record<string, unknown> }) {
      const account = {
        id: randomUUID(),
        email: input.email,
        password: input.password,
        app_metadata: input.app_metadata,
      };
      accounts.set(account.id, account);
      await database!.admin("INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)", [
        account.id,
        account.email,
        JSON.stringify(account.app_metadata),
      ]);
      return { data: { user: account }, error: null };
    },
    async updateUserById(id: string, change: { password?: string; app_metadata?: Record<string, unknown> }) {
      const account = accounts.get(id);
      if (!account) return { data: { user: null }, error: { status: 404 } };
      account.password = change.password ?? account.password;
      account.app_metadata = { ...account.app_metadata, ...change.app_metadata };
      return { data: { user: account }, error: null };
    },
    async deleteUser(id: string) {
      accounts.delete(id);
      await database!.admin("DELETE FROM auth.users WHERE id=$1", [id]);
      return { data: {}, error: null };
    },
  };
}

export async function verifiedAuthClaims(context: Context) {
  const claims = claimsOf(context.request.cookies.get(cookie)?.value);
  return claims && { authUserId: claims.sub, authSessionId: claims.session_id };
}
