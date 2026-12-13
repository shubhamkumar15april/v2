import type { NextRequest } from "next/server";
import { dispatch } from "@/server/api/dispatch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (request: NextRequest) => dispatch(request);
export const POST = (request: NextRequest) => dispatch(request);
export const PUT = (request: NextRequest) => dispatch(request);
export const PATCH = (request: NextRequest) => dispatch(request);
export const DELETE = (request: NextRequest) => dispatch(request);
