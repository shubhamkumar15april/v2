import { test, expect, type APIRequestContext } from "@playwright/test";

/**
 * Cross-branch object access (BOLA) check, SecurityAudit S-06.
 *
 * Records are created in branch B; the same Owner session then switches back to branch A and asks for those
 * records by id. Every `{id}` read and write must answer as if the record did not exist (404), never 200, because
 * every lookup is scoped to the session's active branch. Runs after m2-server.spec.ts created the Owner.
 */
const OWNER_EMAIL = "owner.e2e@example.com";
const OWNER_PASSWORD = "forge owner e2e passphrase 2026";

type Json = Record<string, unknown>;

class Api {
  private csrf = "";

  constructor(private readonly request: APIRequestContext, private readonly origin: string) {}

  private headers(): Record<string, string> {
    return { Origin: this.origin, "Content-Type": "application/json", ...(this.csrf ? { "X-CSRF-TOKEN": this.csrf } : {}) };
  }

  private remember(body: unknown) {
    const token = (body as Json | null)?.csrfToken;
    if (typeof token === "string" && token) this.csrf = token;
  }

  async get(path: string) {
    const response = await this.request.get(`/api/v1${path}`, { headers: this.headers() });
    return { status: response.status(), body: (await response.json().catch(() => null)) as Json | null };
  }

  async send(method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, data?: Json, extra: Record<string, string> = {}) {
    const response = await this.request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...this.headers(), "Idempotency-Key": crypto.randomUUID(), ...extra },
      data: data ?? {},
    });
    const body = (await response.json().catch(() => null)) as Json | null;
    this.remember(body);
    return { status: response.status(), body };
  }

  async signIn() {
    this.remember((await this.get("/session")).body);
    const login = await this.send("POST", "/auth/login", { email: OWNER_EMAIL, password: OWNER_PASSWORD });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    this.remember((await this.get("/session")).body);
  }

  async created(path: string, data: Json): Promise<string> {
    const result = await this.send("POST", path, data);
    expect(result.status, `${path}: ${JSON.stringify(result.body)}`).toBe(201);
    // Most writes return the record itself; a few wrap it (POST /branches -> { branch: { id } }).
    const body = result.body as Json;
    const nested = Object.values(body).find((v): v is Json => typeof v === "object" && v !== null && "id" in v);
    return String(body.id ?? nested?.id);
  }
}

test.describe.serial("Branch isolation on {id} routes (BOLA)", () => {
  test("records from another branch are invisible from the active branch", async ({ request, baseURL }) => {
    const api = new Api(request, new URL(baseURL ?? "http://127.0.0.1:3005").origin);
    await api.signIn();

    const home = String(((await api.get("/session")).body as Json).branchId);
    expect(home).toMatch(/^br_/);

    const otherBranch = await api.created("/branches", { name: `Isolation ${Date.now()}` });
    expect((await api.send("POST", "/auth/switch-branch", { branchId: otherBranch })).status).toBe(200);

    const suffix = String(Date.now()).slice(-7);
    const ids = {
      member: await api.created("/members", { firstName: "Isolated", lastName: "Member", phone: `98${suffix}1` }),
      plan: await api.created("/plans", { name: `Isolated plan ${suffix}`, durationDays: 30, priceMinor: 100000 }),
      trainer: await api.created("/trainers", { name: `Isolated trainer ${suffix}` }),
      lead: await api.created("/leads", { firstName: "Isolated", lastName: "Lead", phone: `97${suffix}2` }),
    };

    // Sanity: the records are readable inside their own branch.
    expect((await api.get(`/members/${ids.member}`)).status).toBe(200);

    expect((await api.send("POST", "/auth/switch-branch", { branchId: home })).status).toBe(200);
    expect(String(((await api.get("/session")).body as Json).branchId)).toBe(home);

    const reads = [
      `/members/${ids.member}`,
      `/members/${ids.member}/workspace`,
      `/members/${ids.member}/delete-check`,
      `/members/${ids.member}/history`,
      `/members/${ids.member}/export`,
      `/members/${ids.member}/messaging-consent`,
      `/members/${ids.member}/workout-plans`,
      `/members/${ids.member}/consents`,
      `/members/${ids.member}/assessments`,
      `/plans/${ids.plan}`,
      `/trainers/${ids.trainer}`,
      `/trainers/${ids.trainer}/availability`,
      `/leads/${ids.lead}`,
    ];
    const leaked: string[] = [];
    for (const path of reads) {
      const { status } = await api.get(path);
      if (status !== 404) leaked.push(`GET ${path} -> ${status}`);
    }

    const writes: Array<[method: "PATCH" | "POST", path: string, body: Json]> = [
      ["PATCH", `/members/${ids.member}`, { notes: "cross-branch write" }],
      ["PATCH", `/plans/${ids.plan}`, { description: "cross-branch write" }],
      ["PATCH", `/trainers/${ids.trainer}`, { specialty: "cross-branch write" }],
      ["PATCH", `/leads/${ids.lead}`, { notes: "cross-branch write" }],
    ];
    for (const [method, path, body] of writes) {
      const { status } = await api.send(method, path, body, { "If-Match": '"1"' });
      if (status !== 404) leaked.push(`${method} ${path} -> ${status}`);
    }

    expect(leaked, "every cross-branch id must look like a missing record").toEqual([]);
  });
});
