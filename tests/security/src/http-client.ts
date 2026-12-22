import { config, origin } from "./config.ts";

export interface HttpResult {
  status: number;
  headers: Headers;
  text: string;
  /** Parsed JSON body, or null when the body is empty or not JSON. */
  body: Record<string, unknown> | null;
  /** Every Set-Cookie line of the response. */
  setCookies: string[];
}

export interface RequestOptions {
  headers?: Record<string, string>;
  /** A JSON-serializable body, or a raw string sent as is. */
  body?: unknown;
  /** Send the browser's double-submit CSRF token (default true for unsafe methods once one is known). */
  csrf?: boolean;
  /** Wait out 429 responses (Retry-After) and retry; off when the test is about rate limiting. */
  retryThrottled?: boolean;
}

const unsafe = (method: string) => !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());

/**
 * A minimal browser-like client: a cookie jar, the same-origin `Origin` header and the CSRF token the app hands out on
 * `GET /api/v1/session`. Tests change one of these at a time to prove the server rejects the request without it.
 */
export class SecurityClient {
  readonly cookies = new Map<string, string>();
  csrfToken = "";

  async request(method: string, path: string, options: RequestOptions = {}): Promise<HttpResult> {
    const headers: Record<string, string> = { Accept: "application/json", Origin: origin };
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (unsafe(method) && (options.csrf ?? true) && this.csrfToken) headers["X-CSRF-TOKEN"] = this.csrfToken;
    let payload: string | undefined;
    if (options.body !== undefined) {
      payload = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
      headers["Content-Type"] = "application/json";
    }
    Object.assign(headers, options.headers);
    for (const [key, value] of Object.entries(headers)) if (value === "") delete headers[key];

    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`${config.baseUrl}${path}`, { method, headers, body: payload, redirect: "manual" });
      const text = await response.text();
      if (response.status === 429 && (options.retryThrottled ?? false) && attempt < 3) {
        const wait = Number(response.headers.get("retry-after") ?? "60");
        await new Promise((resolve) => setTimeout(resolve, (Math.min(Math.max(wait, 1), 65) + 1) * 1000));
        continue;
      }
      const setCookies = response.headers.getSetCookie();
      for (const line of setCookies) {
        const [pair] = line.split(";");
        const index = pair.indexOf("=");
        const name = pair.slice(0, index).trim();
        const value = pair.slice(index + 1).trim();
        if (value && !/max-age=0/i.test(line)) this.cookies.set(name, value);
        else this.cookies.delete(name);
      }
      let body: Record<string, unknown> | null = null;
      try {
        body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
      } catch {
        body = null;
      }
      if (typeof body?.csrfToken === "string" && body.csrfToken) this.csrfToken = body.csrfToken;
      return { status: response.status, headers: response.headers, text, body, setCookies };
    }
  }

  get(path: string, options?: RequestOptions) {
    return this.request("GET", path, options);
  }

  post(path: string, body: unknown = {}, options?: RequestOptions) {
    return this.request("POST", path, { ...options, body });
  }

  /** Anonymous session probe: sets the CSRF cookie and token. */
  async prime(): Promise<HttpResult> {
    return this.get("/api/v1/session");
  }

  async signIn(email = config.email, password = config.password): Promise<HttpResult> {
    await this.prime();
    const result = await this.post("/api/v1/auth/login", { email, password });
    if (result.status === 200) await this.prime();
    return result;
  }
}

/** Finds the Set-Cookie line for a cookie name. */
export const cookieLine = (result: HttpResult, name: string) =>
  result.setCookies.find((line) => line.toLowerCase().startsWith(`${name.toLowerCase()}=`));
