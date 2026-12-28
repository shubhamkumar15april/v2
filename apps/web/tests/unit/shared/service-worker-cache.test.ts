import { readFileSync } from "node:fs";
import vm from "node:vm";
import { expect, it } from "vitest";

/** public/sw.js with an in-memory Cache, which lists its entries oldest first as browsers do. */
function startWorker(stored: string[]) {
  const entries = new Map(stored.map((url) => [url, new Response("old")]));
  const cache = {
    keys: async () => [...entries.keys()].map((url) => ({ url })),
    delete: async (request: { url: string }) => entries.delete(request.url),
    put: async (request: { url: string }, response: Response) => void entries.set(request.url, response),
  };
  const handlers: Record<string, (event: object) => void> = {};
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), {
    URL,
    self: {
      location: { origin: "https://forge.example" },
      clients: { claim: async () => undefined },
      addEventListener: (name: string, handler: (event: object) => void) => (handlers[name] = handler),
    },
    caches: { open: async () => cache, match: async () => undefined },
    fetch: async () => Object.defineProperty(new Response("new"), "type", { value: "basic" }),
  });
  return { entries, handlers };
}

it("keeps the newest 300 build files, and the shell's own files, once a new one comes in", async () => {
  const site = "https://forge.example";
  const files = Array.from({ length: 450 }, (_, i) => `${site}/_next/static/chunks/${i}.js`);
  const { entries, handlers } = startWorker([`${site}/offline`, ...files]);
  const added = `${site}/_next/static/chunks/new.js`;
  let answer: Promise<Response> | undefined;
  let stored: Promise<unknown> | undefined;
  handlers.fetch!({
    request: { url: added, method: "GET", mode: "cors", headers: new Headers() },
    respondWith: (work: Promise<Response>) => (answer = work),
    waitUntil: (work: Promise<unknown>) => (stored = work),
  });
  expect(await (await answer)!.text()).toBe("new");
  await stored;
  expect([...entries.keys()]).toEqual([`${site}/offline`, ...files.slice(151), added]);
});
