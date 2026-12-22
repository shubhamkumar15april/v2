import { NextResponse } from "next/server";
import { isDemoMode } from "@/shared/config/mode";

export const dynamic = "force-dynamic";

/**
 * Web-layer liveness and configuration readiness endpoint.
 */
export async function GET() {
  if (isDemoMode()) {
    return NextResponse.json({ status: "ok", mode: "demo", layer: "web" }, { status: 200 });
  }
  const hasDatabase = Boolean(
    process.env.FORGE_DATABASE_URL || (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")],
  );
  const hasSupabase = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY);
  const ready = hasDatabase && hasSupabase;
  return NextResponse.json(
    {
      status: ready ? "ok" : "degraded",
      mode: "server",
      layer: "web",
      checks: { databaseConfigured: hasDatabase, authConfigured: hasSupabase },
    },
    { status: ready ? 200 : 503 },
  );
}
