"use client";

import React, { useEffect, useRef, useState } from "react";
import { cn } from "../lib/utils";

/**
 * Mounts its children (and so sends their requests) when they are about to scroll into view, then keeps them mounted.
 * Never wrap anything staff must act on: payments, balances, alerts, access warnings. Without IntersectionObserver the
 * children mount at once. `placeholderClassName` reserves the space so the page does not jump.
 */
export function WhenVisible({
  children,
  placeholderClassName = "min-h-40",
}: {
  children: React.ReactNode;
  placeholderClassName?: string;
}) {
  const [near, setNear] = useState(false);
  const marker = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = marker.current;
    if (near || !element) return;
    const Observer = window.IntersectionObserver as typeof IntersectionObserver | undefined;
    if (!Observer) {
      const timer = setTimeout(() => setNear(true), 0);
      return () => clearTimeout(timer);
    }
    const observer = new Observer(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);

  return near ? <>{children}</> : <div ref={marker} aria-hidden="true" className={cn(placeholderClassName)} />;
}
