import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isSignedJobRequest, JOB_HEADER } from "@/server/api/job-signature";
import { createEdgeWorker } from "../../../worker/edge-proxy";
import { runSchedule, signJobRequest } from "../../../worker/scheduled";

// 32 zero-ish bytes: a fixed test value, not a real secret.
const appSecret = Buffer.alloc(32, 251).toString("base64url");

describe("the five-minute timer", () => {
  beforeEach(() => vi.stubEnv("FORGE_APP_SECRET", appSecret));
  afterEach(() => vi.unstubAllEnvs());

  it("signs a request the server accepts, for five minutes only", async () => {
    const now = Date.UTC(2026, 11, 24, 10);
    const header = await signJobRequest(appSecret, now / 1000);
    expect(isSignedJobRequest(header, now)).toBe(true);
    expect(isSignedJobRequest(header, now + 299_000)).toBe(true);
    expect(isSignedJobRequest(header, now + 301_000)).toBe(false);
    expect(isSignedJobRequest(header.replace(/^\d+/, String(now / 1000 + 1)), now)).toBe(false);
    expect(isSignedJobRequest(await signJobRequest(Buffer.alloc(32, 1).toString("base64url"), now / 1000), now)).toBe(
      false,
    );
    for (const bad of [null, "", "x", "1.2"]) expect(isSignedJobRequest(bad, now)).toBe(false);
  });

  it("calls the BFF inside the Worker and fails the run when it does not answer 200", async () => {
    const next = { fetch: vi.fn(async (request: Request) => Response.json({ url: request.url })) };
    await runSchedule(next, { FORGE_APP_SECRET: appSecret }, {});
    const request = next.fetch.mock.calls[0]![0];
    expect(new URL(request.url).pathname).toBe("/api/internal/jobs");
    expect(request.method).toBe("POST");
    expect(isSignedJobRequest(request.headers.get(JOB_HEADER))).toBe(true);

    next.fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(runSchedule(next, { FORGE_APP_SECRET: appSecret }, {})).rejects.toThrow(
      "Scheduled jobs answered 404.",
    );
    await expect(runSchedule(next, {}, {})).rejects.toThrow("FORGE_APP_SECRET is not set");
  });

  it.each(["/api/internal/jobs", "/api/internal", "//api//internal/jobs", "/API/Internal/jobs"])(
    "is refused at the edge from outside: %s",
    async (path) => {
      const next = { fetch: vi.fn(async () => new Response("next")) };
      const request = new Request(`https://forge.example${path}`, { method: "POST" });
      expect((await createEdgeWorker(next).fetch(request, {}, {})).status).toBe(404);
      expect(next.fetch).not.toHaveBeenCalled();
    },
  );
});
