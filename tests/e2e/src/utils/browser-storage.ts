import type { Page } from "@playwright/test";

/** URLs held in the page's Cache Storage (the service worker must never cache API or business data). */
export function cachedUrls(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    if (!("caches" in window)) return [];
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) urls.push(request.url);
    }
    return urls;
  });
}

export function hasServiceWorkerController(page: Page): Promise<boolean> {
  return page.evaluate(() => Boolean(navigator.serviceWorker.controller));
}
