import type { NextRequest } from "next/server";
import { isSignedJobRequest, JOB_HEADER } from "@/server/api/job-signature";
import { runScheduledJobs } from "@/server/features/scheduled-jobs";
import { isDemoMode } from "@/shared/config/mode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The five-minute timer's door into the BFF. Not part of the API contract: only this Worker's own schedule can call it
 * (worker/scheduled.ts signs the request, and the edge refuses /api/internal from outside).
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (isDemoMode() || !isSignedJobRequest(request.headers.get(JOB_HEADER))) return new Response(null, { status: 404 });
  return Response.json(await runScheduledJobs(request), { headers: { "Cache-Control": "no-store" } });
}
