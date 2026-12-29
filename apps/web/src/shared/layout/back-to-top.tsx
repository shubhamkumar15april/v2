"use client";

import React, { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";

/** Appears after about two screens of a long list. On phones it sits above the bottom bar. */
export function BackToTop() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const update = () => setVisible(window.scrollY > window.innerHeight * 1.5);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  if (!visible) return null;
  return (
    <button
      type="button"
      onClick={() => {
        const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
      }}
      className="back-to-top no-print glass-popover fixed right-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-20 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--color-border)] px-4 text-sm font-medium text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)] lg:right-8 lg:bottom-6 lg:min-h-10"
    >
      <ArrowUp className="h-4 w-4" aria-hidden="true" />
      Back to top
    </button>
  );
}
