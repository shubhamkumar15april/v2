"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, X } from "lucide-react";

let stack: HTMLElement | null = null;

/** One stack for every toast, on <body>: above dialogs, and never cut off by the card that shows the message. */
function toastStack(): HTMLElement {
  if (!stack?.isConnected) {
    stack = document.createElement("div");
    stack.className = "toast-stack no-print";
    // A press on a toast is not a press outside an open dialog: it must not close it.
    stack.addEventListener("pointerdown", (event) => event.stopPropagation());
    document.body.append(stack);
  }
  return stack;
}
const nothing = () => () => {};

/** Messages whose page or tab closed before they had been read. `ToastHost` shows them for the rest of their time. */
let left: readonly { id: number; text: string }[] = [];
const NONE: typeof left = [];
const listeners = new Set<() => void>();
let nextId = 0;
const setLeft = (next: typeof left) => {
  left = next;
  for (const tell of listeners) tell();
};
const watchLeft = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** Once, in the app's frame, for as long as someone is signed in: messages about one account never reach the next. */
export function ToastHost() {
  const place = useSyncExternalStore(nothing, toastStack, () => null);
  const messages = useSyncExternalStore(
    watchLeft,
    () => left,
    () => NONE,
  );
  useEffect(() => {
    hosts += 1;
    return () => {
      hosts -= 1;
      if (hosts === 0) setLeft(NONE);
    };
  }, []);
  if (!place) return null;
  return createPortal(
    messages.map(({ id, text }) => (
      <ToastCard key={id} text={text} onClose={() => setLeft(left.filter((message) => message.id !== id))} />
    )),
    place,
  );
}
let hosts = 0;

/** Long enough to read: five seconds, and more for a long sentence. */
export const toastTime = (text: string) => Math.max(5000, 2000 + text.length * 70);

/**
 * "Saved" and the like, in view wherever the page is scrolled to. It goes away by itself, but not while it is pointed
 * at, focused or in a hidden tab. Only for something that worked and needs nothing more: an error, or a message with a
 * link or a result to keep, stays on the page in a `Notice`.
 * When its tab or page closes, the message stays for its time (`ToastHost`).
 * Keep it mounted with an empty message, so that screen readers know the place before the words arrive.
 */
export function Toast({ children, onClose }: { children: string | null | undefined; onClose: () => void }) {
  const place = useSyncExternalStore(nothing, toastStack, () => null);
  const latest = useRef({ text: children, onClose });
  useEffect(() => {
    latest.current = { text: children, onClose };
  });
  useEffect(
    () => () => {
      const { text, onClose: close } = latest.current;
      if (!text || hosts === 0) return;
      setLeft([...left, { id: nextId++, text }]);
      // The page may keep the message for when it is back: it has been handed over.
      close();
    },
    [],
  );
  if (!place) return null;
  return createPortal(
    <div role="status" aria-live="polite">
      {children ? <ToastCard key={children} text={children} onClose={onClose} /> : null}
    </div>,
    place,
  );
}

function ToastCard({ text, onClose }: { text: string; onClose: () => void }) {
  const [held, setHeld] = useState(false);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (held) return;
    let timer: number | undefined;
    const run = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== "hidden") timer = window.setTimeout(() => close.current(), toastTime(text));
    };
    run();
    document.addEventListener("visibilitychange", run);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [text, held]);

  return (
    <div
      className="toast glass-popover"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-success-text)]" aria-hidden="true" />
      <p className="min-w-0 flex-1 wrap-anywhere">{text}</p>
      <button
        type="button"
        aria-label="Dismiss message"
        onClick={onClose}
        className="-my-1.5 -mr-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)] max-sm:-my-3 max-sm:h-11 max-sm:w-11"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
