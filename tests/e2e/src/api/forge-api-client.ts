import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext } from "@playwright/test";
import type { UserData } from "@data/models";

export type Json = Record<string, unknown>;
export interface ApiResult {
  status: number;
  body: Json | null;
}
type WriteMethod = "POST" | "PATCH" | "PUT" | "DELETE";

/**
 * Thin client for `/api/v1` with the browser's security contract: Origin header, double-submit CSRF token
 * (refreshed from every response that returns one) and an Idempotency-Key on writes. Built on a page's
 * request context, it shares cookies with that page, so signing in here also signs the page in.
 */
export class ForgeApiClient {
  private csrf = "";

  constructor(
    private readonly request: APIRequestContext,
    private readonly origin: string,
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Origin: this.origin,
      "Content-Type": "application/json",
      ...(this.csrf ? { "X-CSRF-TOKEN": this.csrf } : {}),
      ...extra,
    };
  }

  private remember(body: Json | null): void {
    const token = body?.csrfToken;
    if (typeof token === "string" && token) this.csrf = token;
  }

  async get(path: string): Promise<ApiResult> {
    const response = await this.request.get(`/api/v1${path}`, { headers: this.headers() });
    const body = (await response.json().catch(() => null)) as Json | null;
    this.remember(body);
    return { status: response.status(), body };
  }

  async send(
    method: WriteMethod,
    path: string,
    data: Json = {},
    headers: Record<string, string> = {},
  ): Promise<ApiResult> {
    const response = await this.request.fetch(`/api/v1${path}`, {
      method,
      headers: this.headers({ "Idempotency-Key": randomUUID(), ...headers }),
      data,
    });
    const body = (await response.json().catch(() => null)) as Json | null;
    this.remember(body);
    return { status: response.status(), body };
  }

  /** Signs in through the API (fast path for tests whose subject is not the login screen). */
  async signIn(user: Pick<UserData, "email" | "password">): Promise<void> {
    await this.get("/session");
    const login = await this.send("POST", "/auth/login", { email: user.email, password: user.password });
    expect(login.status, `sign-in failed: ${JSON.stringify(login.body)}`).toBe(200);
    await this.get("/session");
  }

  async session(): Promise<Json> {
    const { status, body } = await this.get("/session");
    expect(status).toBe(200);
    return body ?? {};
  }

  async switchBranch(branchId: string): Promise<void> {
    const { status, body } = await this.send("POST", "/auth/switch-branch", { branchId });
    expect(status, JSON.stringify(body)).toBe(200);
  }

  /** POSTs a create and returns the new record's id (some writes wrap the record, e.g. `{ branch: { id } }`). */
  async create(path: string, data: Json): Promise<string> {
    const { status, body } = await this.send("POST", path, data);
    expect(status, `${path}: ${JSON.stringify(body)}`).toBe(201);
    const record = body ?? {};
    const nested = Object.values(record).find((v): v is Json => typeof v === "object" && v !== null && "id" in v);
    return String(record.id ?? nested?.id);
  }

  /** Finds a member id by name search, or throws. */
  async findMemberId(query: string): Promise<string> {
    const { status, body } = await this.get(`/members?q=${encodeURIComponent(query)}&limit=5`);
    expect(status).toBe(200);
    const first = (body?.items as Json[] | undefined)?.[0];
    if (!first?.id) throw new Error(`No member matches "${query}".`);
    return String(first.id);
  }
}
