"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useDemoStore } from "@/demo/demo-store";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";
import { checkOnlinePayment, startOnlinePayment, stopOnlinePayment, type OnlinePayment } from "../api/online-payments";

/** The first two minutes, while the member is paying at the desk, are checked often; after that less. */
const FAST_CHECK_MS = 4_000;
const SLOW_CHECK_MS = 10_000;
const FAST_FOR_MS = 2 * 60_000;
/** Then checking waits for the desk: an unattended screen must not keep a session alive. */
const STOP_CHECKING_AFTER_MS = 15 * 60_000;

export interface OnlinePaymentResult {
  invoiceId: string;
  paymentId: string | null;
  amountMinor: number;
  currency: string;
}

export type OnlinePaymentView =
  | { phase: "starting" }
  | { phase: "waiting"; request: OnlinePayment; paused: boolean; note: string | null }
  /** Paid, but it no longer fits the invoice: the money is on the owner's alerts. */
  | { phase: "review"; request: OnlinePayment }
  | { phase: "expired" }
  | { phase: "failed"; message: string }
  | { phase: "paid"; request: OnlinePayment };

export interface OnlinePaymentTarget {
  invoiceId: string;
  amountMinor: number;
  currency: string;
  /** Continue this waiting request instead of starting one. */
  requestId?: string | null;
  /** The member pays for themself in the portal: always all that is due, and they cannot stop the link. */
  forMember?: boolean;
  onPaid: (result: OnlinePaymentResult) => void;
  /** The link was stopped; nothing was paid. */
  onStopped: () => void;
}

const message = (err: unknown, fallback: string) => (err instanceof ApiProblemError ? err.message : fallback);

function demoRequest(amountMinor: number, currency: string): OnlinePayment {
  return {
    id: "opr_demo",
    status: "open",
    amountMinor,
    currency,
    payUrl: "https://example.com/forge-demo-payment",
    expiresAt: new Date(Date.now() + 24 * 3_600_000).toISOString(),
    paymentId: null,
    testMode: true,
  };
}

/** Runs one online payment while its screen is open: starts it, watches it until it is paid, and stops it on request. */
export function useOnlinePayment({
  invoiceId,
  amountMinor,
  currency,
  requestId = null,
  forMember = false,
  onPaid,
  onStopped,
}: OnlinePaymentTarget) {
  const demo = isDemoMode();
  const { apiFetch } = useSession();
  const { state, recordPayment } = useDemoStore();
  const [view, setView] = useState<OnlinePaymentView>(() =>
    isDemoMode()
      ? {
          phase: "waiting",
          request: demoRequest(amountMinor, currency),
          paused: false,
          note: null,
        }
      : { phase: "starting" },
  );
  const [run, setRun] = useState(0);
  const [stopping, setStopping] = useState(false);
  const knownId = useRef(requestId);
  const finished = useRef(false);
  const callbacks = useRef({ onPaid, onStopped });
  useEffect(() => {
    callbacks.current = { onPaid, onStopped };
  });

  /** Shows a state that came back; true while the request still waits. */
  const show = useCallback(
    (request: OnlinePayment, note: string | null = null): boolean => {
      knownId.current = request.id;
      if (request.status === "open") {
        setView({ phase: "waiting", request, paused: false, note });
        return true;
      }
      if (request.status === "paid") {
        setView({ phase: "paid", request });
        // A check and a stop can both come back paid; the screen moves on once.
        if (!finished.current) {
          finished.current = true;
          callbacks.current.onPaid({
            invoiceId,
            paymentId: request.paymentId,
            amountMinor: request.amountMinor,
            currency: request.currency,
          });
        }
      } else {
        setView(request.status === "review" ? { phase: "review", request } : { phase: "expired" });
      }
      return false;
    },
    [invoiceId],
  );

  useEffect(() => {
    if (demo) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let waitingForScreen = false;
    const began = Date.now();

    const schedule = () => {
      const waited = Date.now() - began;
      if (waited > STOP_CHECKING_AFTER_MS) {
        setView((current) => (current.phase === "waiting" ? { ...current, paused: true } : current));
        return;
      }
      timer = setTimeout(() => void check(), waited < FAST_FOR_MS ? FAST_CHECK_MS : SLOW_CHECK_MS);
    };
    const check = async () => {
      const id = knownId.current;
      if (!active || !id) return;
      if (document.hidden) {
        waitingForScreen = true;
        return;
      }
      try {
        const request = await checkOnlinePayment(apiFetch, invoiceId, id);
        if (active && show(request)) schedule();
      } catch (err) {
        if (!active) return;
        const status = err instanceof ApiProblemError ? err.status : 0;
        if (status === 401 || status === 403 || status === 404) {
          setView({ phase: "failed", message: message(err, "The payment could not be checked.") });
          return;
        }
        setView((current) =>
          current.phase === "waiting" ? { ...current, note: "Could not check just now. Trying again." } : current,
        );
        schedule();
      }
    };
    const onVisible = () => {
      if (document.hidden || !waitingForScreen) return;
      waitingForScreen = false;
      void check();
    };

    const id = knownId.current;
    (id
      ? checkOnlinePayment(apiFetch, invoiceId, id)
      : startOnlinePayment(apiFetch, invoiceId, forMember ? null : amountMinor)
    )
      .then((request) => {
        if (active && show(request)) schedule();
      })
      .catch((err: unknown) => {
        if (active) setView({ phase: "failed", message: message(err, "The online payment could not be started.") });
      });
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [amountMinor, apiFetch, demo, forMember, invoiceId, run, show]);

  /** Checks at once, and starts watching again after a pause. */
  const checkNow = () => setRun((n) => n + 1);

  /** A new link after the last one ended or failed. */
  const restart = () => {
    knownId.current = null;
    setView({ phase: "starting" });
    setRun((n) => n + 1);
  };

  const stop = async () => {
    const id = knownId.current;
    if (demo || !id || view.phase !== "waiting") {
      onStopped();
      return;
    }
    setStopping(true);
    try {
      const request = await stopOnlinePayment(apiFetch, invoiceId, id);
      if (request.status === "cancelled" || request.status === "expired") onStopped();
      else show(request);
    } catch (err) {
      const note = message(err, "The payment link could not be stopped. Try again.");
      setView((current) => (current.phase === "waiting" ? { ...current, note } : current));
    } finally {
      setStopping(false);
    }
  };

  /** Demo only: the member "pays", recorded like a real confirmation. */
  const simulate = () => {
    const invoice = state.invoices.find((i) => i.id === invoiceId);
    if (!invoice || view.phase !== "waiting") return;
    const externalReference = `pay_demo${String(state.payments.length + 1).padStart(4, "0")}`;
    const saved = recordPayment({ memberId: invoice.memberId, amountMinor, method: "razorpay", externalReference });
    if (saved.ok && saved.data) show({ ...view.request, status: "paid", paymentId: saved.data.id });
    else setView({ phase: "failed", message: saved.error ?? "The payment was not recorded." });
  };

  return { view, stopping, stop, checkNow, restart, simulate: demo ? simulate : null };
}
