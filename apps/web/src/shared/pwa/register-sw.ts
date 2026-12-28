"use client";

import { useEffect, useState } from "react";
import { storageName } from "../config/mode";

export function useServiceWorkerUpdate() {
  const [updateReady, setUpdateReady] = useState<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }

    if (process.env.NODE_ENV !== "production") {
      // In development, remove any stale production SW/caches so old static chunks or /offline never hijack next dev.
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
      if ("caches" in window) {
        void caches
          .keys()
          .then((keys) =>
            Promise.all(keys.filter((k) => k.startsWith(storageName("static-shell-"))).map((k) => caches.delete(k))),
          )
          .catch(() => {});
      }
      return;
    }

    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registration) => {
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              setUpdateReady(registration);
            }
          });
        });
      })
      .catch(() => {
        // Registration errors remain non-blocking; core online app continues normally.
      });
  }, []);

  const applyUpdate = () => {
    if (updateReady?.waiting) {
      let reloaded = false;
      const finish = () => {
        if (reloaded) return;
        reloaded = true;
        window.location.reload();
      };
      navigator.serviceWorker.addEventListener("controllerchange", finish, { once: true });
      window.setTimeout(finish, 1500);
      updateReady.waiting.postMessage({ type: "SKIP_WAITING" });
    }
  };

  return { hasUpdate: Boolean(updateReady), applyUpdate };
}
