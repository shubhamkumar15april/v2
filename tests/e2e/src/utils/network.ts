import type { Page, Request } from "@playwright/test";

const writeMethods = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/** Records every write request to `/api/` made by a page (demo mode must make none, AC-050). */
export class ApiWriteRecorder {
  private readonly writes: string[] = [];
  private readonly listener = (request: Request) => {
    if (writeMethods.has(request.method()) && request.url().includes("/api/")) {
      this.writes.push(`${request.method()} ${request.url()}`);
    }
  };

  constructor(private readonly page: Page) {
    page.on("request", this.listener);
  }

  get recorded(): readonly string[] {
    return this.writes;
  }

  stop(): void {
    this.page.off("request", this.listener);
  }
}

/** Collects every request that is not for the demo's own files: the demo has no server and talks to nobody. */
export function requestsOutsideTheDemo(page: Page, baseURL: string): string[] {
  const outside: string[] = [];
  const own = new URL(baseURL).origin;
  page.context().on("request", (request) => {
    const url = new URL(request.url());
    if (!url.protocol.startsWith("http")) return;
    if (url.origin !== own || url.pathname.startsWith("/api/")) outside.push(`${request.method()} ${request.url()}`);
  });
  return outside;
}

/** Waits for the app's single start-up read, which carries the saved preferences. */
export function appStartResponse(page: Page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/session" &&
      response.url().includes("include=") &&
      response.status() === 200,
  );
}

/** Waits for the user's own preferences to be saved. */
export function preferencesSaved(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/me/preferences") &&
      response.request().method() === "PUT" &&
      response.status() === 200,
  );
}
