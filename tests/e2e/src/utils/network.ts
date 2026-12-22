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

/** Waits for a successful `/api/v1/me/preferences` call with the given method. */
export function preferencesResponse(page: Page, method: "GET" | "PUT" | "DELETE") {
  return page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/me/preferences") &&
      response.request().method() === method &&
      response.status() === 200,
  );
}
