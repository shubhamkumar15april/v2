import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const resolve4Mock = vi.fn<() => Promise<string[]>>();
const httpsRequestMock = vi.fn();

vi.mock("node:dns/promises", () => ({
  Resolver: class {
    setServers = vi.fn();
    resolve4 = resolve4Mock;
  },
}));

vi.mock("node:https", () => ({
  request: httpsRequestMock,
}));

import { clearSupabaseFetchDnsCache, createSupabaseFetch } from "@/server/platform/supabase-fetch";

describe("createSupabaseFetch DNS fallback", () => {
  const originalSupabaseUrl = process.env.SUPABASE_URL;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.SUPABASE_URL = "https://proj.supabase.co";
    clearSupabaseFetchDnsCache();
    resolve4Mock.mockReset();
    httpsRequestMock.mockReset();
  });

  afterEach(() => {
    process.env.SUPABASE_URL = originalSupabaseUrl;
    globalThis.fetch = originalFetch;
  });

  it("uses native fetch directly on normal DNS environments", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await createSupabaseFetch()("https://proj.supabase.co/auth/v1/token", { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(resolve4Mock).not.toHaveBeenCalled();
    expect(httpsRequestMock).not.toHaveBeenCalled();
  });

  it("falls back to public DNS + TLS SNI over node:https when OS DNS raises EAI_AGAIN", async () => {
    const dnsError = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("getaddrinfo EAI_AGAIN proj.supabase.co"), { code: "EAI_AGAIN" }),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw dnsError;
      }),
    );
    resolve4Mock.mockResolvedValue(["104.18.38.10"]);

    httpsRequestMock.mockImplementation(
      (
        options: Record<string, unknown>,
        onResponse: (
          res: EventEmitter & { statusCode?: number; statusMessage?: string; headers: Record<string, string> },
        ) => void,
      ) => {
        expect(options.host).toBe("104.18.38.10");
        expect(options.servername).toBe("proj.supabase.co");
        expect(options.rejectUnauthorized).toBe(true);

        const req = new EventEmitter() as EventEmitter & {
          write: ReturnType<typeof vi.fn>;
          end: () => void;
          destroy: ReturnType<typeof vi.fn>;
        };
        req.write = vi.fn();
        req.destroy = vi.fn();
        req.end = () => {
          const res = new EventEmitter() as EventEmitter & {
            statusCode?: number;
            statusMessage?: string;
            headers: Record<string, string>;
          };
          res.statusCode = 200;
          res.statusMessage = "OK";
          res.headers = { "content-type": "application/json" };
          onResponse(res);
          res.emit("data", Buffer.from(JSON.stringify({ access_token: "tok" })));
          res.emit("end");
        };
        return req;
      },
    );

    const res = await createSupabaseFetch()("https://proj.supabase.co/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: "anon" },
      body: JSON.stringify({ email: "owner@example.com" }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ access_token: "tok" });
    expect(resolve4Mock).toHaveBeenCalledTimes(1);
    expect(httpsRequestMock).toHaveBeenCalledTimes(1);
  });

  it("blocks non-public DNS fallback IPs and unrelated hosts", async () => {
    const dnsError = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("getaddrinfo EAI_AGAIN"), { code: "EAI_AGAIN" }),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw dnsError;
      }),
    );
    resolve4Mock.mockResolvedValue(["127.0.0.1", "169.254.169.254"]);

    await expect(createSupabaseFetch()("https://proj.supabase.co/auth/v1/health")).rejects.toThrow("fetch failed");
    await expect(createSupabaseFetch()("https://evil.example.com/auth/v1/health")).rejects.toThrow("fetch failed");
    expect(httpsRequestMock).not.toHaveBeenCalled();
  });
});
