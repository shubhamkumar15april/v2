"use client";

import { useDemoStore } from "@/demo/demo-store";
import { useSession, type BranchListStatus } from "@/shared/auth/session-context";
import { isDemoMode } from "@/shared/config/mode";

/** What invoices and the payment QR show about the current branch. */
export interface BranchProfile {
  name: string;
  currency: string;
  timeZone: string | undefined;
  /** Whether the address and UPI payee below are known. Until "ready" they are null, which does not mean "not set". */
  details: BranchListStatus;
  /** Reads the address and UPI payee again after "error". */
  reloadDetails: () => Promise<void>;
  address: string | null;
  upiVpa: string | null;
  upiPayeeName: string | null;
  /** Razorpay is connected: Pay now works. The demo simulates it. */
  onlinePayments: boolean;
  /** First month of the financial year (1–12; 4 is April). */
  financialYearStartMonth: number;
}

const nothingToReload = async () => {};

/**
 * The current branch (demo branch in demo mode). Name, currency and time zone come with the session, so they are known
 * as soon as a screen shows. The address and the UPI payee that Owners set in Settings › Branch & policies come from
 * GET /branches, which every session may call; check `details` before treating them as empty.
 */
export function useBranchProfile(): BranchProfile {
  const { state } = useDemoStore();
  const { branches, branchesStatus, refreshBranches, branchName, branchCurrency, branchTimeZone } = useSession();
  if (isDemoMode()) {
    const b = state.branch;
    return {
      name: b.name,
      currency: b.currency,
      timeZone: b.timeZone,
      details: "ready",
      reloadDetails: nothingToReload,
      address: b.address ?? null,
      upiVpa: b.upiVpa ?? null,
      upiPayeeName: b.upiPayeeName ?? null,
      onlinePayments: true,
      financialYearStartMonth: b.financialYearStartMonth,
    };
  }
  // After a failed refresh the list on hand may be out of date: never pay an old UPI ID from it.
  const current = branchesStatus === "ready" ? branches.find((branch) => branch.isCurrent) : undefined;
  return {
    name: branchName ?? "",
    currency: branchCurrency ?? "INR",
    timeZone: branchTimeZone ?? undefined,
    details: branchesStatus,
    reloadDetails: refreshBranches,
    address: current?.address ?? null,
    upiVpa: current?.upiVpa ?? null,
    upiPayeeName: current?.upiPayeeName ?? null,
    onlinePayments: current?.onlinePayments ?? false,
    financialYearStartMonth: current?.financialYearStartMonth ?? 4,
  };
}
