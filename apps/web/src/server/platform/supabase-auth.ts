import "server-only";
import type { NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { hash } from "./crypto";
import { absoluteSeconds } from "./session-lifetime";
import { createSupabaseFetch } from "./supabase-fetch";

const authCookie = "forge_auth";

/** The part of a request this file reads and answers; every request context has it. */
interface CookieExchange {
  request: Pick<NextRequest, "cookies">;
  cookie: (name: string, value: string, maxAge?: number) => void;
}

type VerifiedClaimsResult = {
  authUserId: string | null;
  authSessionId: string | null;
  cookiesToSet: { name: string; value: string; maxAge?: number }[];
};

/**
 * @supabase/ssr keeps its cookie for 400 days. It holds a refresh token, so on a shared desk computer it must not
 * outlive the Forge session it belongs to; every refresh writes it again.
 */
function authCookieMaxAge(value: string, requested?: number): number {
  return value ? Math.min(requested ?? Infinity, absoluteSeconds()) : 0;
}

const inFlightClaims = new Map<string, Promise<VerifiedClaimsResult>>();

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function authAdmin() {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: createSupabaseFetch(8000) },
  }).auth.admin;
}

export function authClient(context: CookieExchange) {
  const cookies = context.request.cookies.getAll();
  return createServerClient(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), {
    cookieOptions: { name: authCookie, httpOnly: true, sameSite: "lax", path: "/" },
    global: { fetch: createSupabaseFetch(8000) },
    cookies: {
      getAll: () => cookies,
      setAll(values) {
        for (const { name, value, options } of values) {
          const previous = cookies.find((cookie) => cookie.name === name);
          if (previous) previous.value = value;
          else cookies.push({ name, value });
          context.cookie(name, value, authCookieMaxAge(value, options.maxAge));
        }
      },
    },
  }).auth;
}

/**
 * Coalesces concurrent claim verifications / JWT refreshes sharing the exact same auth cookie set
 * so parallel page fetches do not race on Supabase's single-use refresh tokens.
 */
export async function verifiedAuthClaims(
  context: CookieExchange,
): Promise<{ authUserId: string; authSessionId: string } | null> {
  const cookies = context.request.cookies
    .getAll()
    .filter((c) => c.name === authCookie || c.name.startsWith(`${authCookie}.`));
  if (cookies.length === 0) return null;
  const cookieKey = hash(
    cookies
      .map((c) => `${c.name}=${c.value}`)
      .sort()
      .join(";"),
  );

  let pending = inFlightClaims.get(cookieKey);
  if (!pending) {
    pending = (async () => {
      const stagedCookies = cookies.map((c) => ({ ...c }));
      const cookiesToSet: { name: string; value: string; maxAge?: number }[] = [];
      const client = createServerClient(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), {
        cookieOptions: { name: authCookie, httpOnly: true, sameSite: "lax", path: "/" },
        global: { fetch: createSupabaseFetch(8000) },
        cookies: {
          getAll: () => stagedCookies,
          setAll(values) {
            for (const { name, value, options } of values) {
              const prev = stagedCookies.find((c) => c.name === name);
              if (prev) prev.value = value;
              else stagedCookies.push({ name, value });
              cookiesToSet.push({ name, value, maxAge: authCookieMaxAge(value, options.maxAge) });
            }
          },
        },
      }).auth;

      const { data, error } = await client.getClaims();
      const sub = data?.claims?.sub;
      const sid = data?.claims?.session_id;
      return {
        authUserId: !error && typeof sub === "string" ? sub : null,
        authSessionId: !error && typeof sid === "string" ? sid : null,
        cookiesToSet,
      };
    })();
    inFlightClaims.set(cookieKey, pending);
    const forget = () => {
      if (inFlightClaims.get(cookieKey) === pending) {
        inFlightClaims.delete(cookieKey);
      }
    };
    // Not finally(): it passes a failure on to a promise nobody handles, which ends a Node process.
    pending.then(forget, forget);
  }

  const result = await pending;
  for (const item of result.cookiesToSet) {
    context.cookie(item.name, item.value, item.maxAge);
  }
  if (!result.authUserId || !result.authSessionId) return null;
  return { authUserId: result.authUserId, authSessionId: result.authSessionId };
}

export function passwordClient() {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: createSupabaseFetch(8000) },
  }).auth;
}
