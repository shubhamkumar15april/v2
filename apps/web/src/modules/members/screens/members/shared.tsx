"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/shared/ui/button";
import type { DerivedMemberStatus } from "@/demo/types";
import { PageHeader } from "@/shared/layout/page-header";
import { MemberAccountPanel, MemberIssuesPanel } from "../../components/member-workspace-panels";
import { useDemoStore } from "@/demo/demo-store";
import { useSession } from "@/shared/auth/session-context";
import { MEMBERS_MENU, SecondaryNav } from "@/shared/navigation";
import { inactiveHref, isInactiveStatus } from "../../lib/status-filter";

type MembersTabId =
  | "directory"
  | "add"
  | "enroll"
  | "payments"
  | "attendance"
  | "renewals"
  | "plans"
  | "account"
  | "complaints"
  | "leads"
  | "issues"
  | "inactive";

const VALID_TABS = new Set<MembersTabId>([
  "directory",
  "add",
  "enroll",
  "payments",
  "attendance",
  "renewals",
  "plans",
  "account",
  "complaints",
  "leads",
  "issues",
  "inactive",
]);

/**
 * Member work that has its own page elsewhere in the app. The rail links there instead of embedding a second copy,
 * so each feature lives on one page; old ?tab= links redirect.
 */
const LINKED_PAGES: Partial<Record<MembersTabId, string>> = {
  payments: "/billing",
  attendance: "/attendance",
  renewals: "/renewals",
  plans: "/plans",
  complaints: "/complaints",
  leads: "/leads",
};

/** Enroll and pay for a member picked inside the workspace (enroll), or Collect payment for their dues (pay_now). */
function enrollHref(memberId: string, step?: "enroll" | "pay_now"): string {
  if (!memberId) return "/members/new";
  const id = encodeURIComponent(memberId);
  return step === "pay_now" ? `/enroll/payment?memberId=${id}` : `/members/new?memberId=${id}`;
}

/**
 * The Quick view drawer's actions, by the member's state: Collect payment when money is due, Renew when the plan
 * has expired, Enroll only when there is no plan at all, and always Open full profile.
 */
export function QuickViewActions({
  memberId,
  accessStatus,
  outstandingMinor,
  canCollect,
}: {
  memberId: string;
  accessStatus: DerivedMemberStatus;
  outstandingMinor: number;
  canCollect: boolean;
}) {
  const id = encodeURIComponent(memberId);
  const profile = `/members/view?id=${id}`;
  return (
    <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-4">
      {canCollect && outstandingMinor > 0 ? (
        <Button asChild variant="secondary" className="flex-1">
          <Link href={enrollHref(memberId, "pay_now")}>Collect payment</Link>
        </Button>
      ) : null}
      {canCollect && accessStatus === "expired" ? (
        <Button asChild variant="secondary" className="flex-1">
          <Link href={`${profile}#renew`}>Renew</Link>
        </Button>
      ) : null}
      {canCollect && (accessStatus === "none" || accessStatus === "inactive") ? (
        <Button asChild variant="secondary" className="flex-1">
          <Link href={enrollHref(memberId, "enroll")}>Enroll</Link>
        </Button>
      ) : null}
      <Button asChild className="flex-1">
        <Link href={profile}>Open full profile</Link>
      </Button>
    </div>
  );
}

const TAB_TITLES: Record<MembersTabId, { title: string; subtitle: string }> = {
  directory: { title: "Members", subtitle: "" },
  add: { title: "Enroll and pay", subtitle: "" },
  enroll: { title: "Enroll and pay", subtitle: "" },
  payments: { title: "Payments & invoices", subtitle: "" },
  plans: { title: "Membership plans", subtitle: "" },
  complaints: { title: "Complaints", subtitle: "" },
  leads: { title: "Leads", subtitle: "" },
  attendance: { title: "Attendance", subtitle: "" },
  renewals: { title: "Renewals", subtitle: "" },
  account: { title: "Member accounts", subtitle: "" },
  issues: { title: "Issues", subtitle: "" },
  inactive: { title: "Members", subtitle: "" },
};

export function MembersHubFrame({
  demo,
  directoryActions,
  directoryContent,
  issuesBadge,
}: {
  demo: boolean;
  directoryActions: React.ReactNode;
  directoryContent: React.ReactNode;
  issuesBadge?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useSession();
  const { state: demoState } = useDemoStore();
  const effectiveRole = demo ? demoState.activeRole : (user?.role ?? null);
  const isDesk = effectiveRole === "owner" || effectiveRole === "manager" || effectiveRole === "reception";

  const rawTab = searchParams.get("tab") as MembersTabId | null;
  const activeTab: MembersTabId = isDesk && rawTab && VALID_TABS.has(rawTab) ? rawTab : "directory";
  const scopedMemberId = searchParams.get("memberId") ?? "";
  const rawStep = searchParams.get("step");
  const scopedStep = rawStep === "enroll" || rawStep === "pay_now" ? rawStep : undefined;

  // Enroll and pay has one address, /members/new, and a new enquiry /leads/new; old ?tab=add links still land there.
  const addHref = searchParams.get("kind") === "lead" ? "/leads/new" : "/members/new";
  const linkedRedirect =
    activeTab === "enroll"
      ? enrollHref(scopedMemberId, scopedStep)
      : activeTab === "add"
        ? addHref
        : activeTab === "inactive"
          ? inactiveHref(searchParams.get("group"))
          : LINKED_PAGES[activeTab];
  useEffect(() => {
    if (linkedRedirect) router.replace(linkedRedirect);
  }, [linkedRedirect, router]);

  /** Moves between workspace tabs (or to a linked page) from inside a panel, carrying the member picked there. */
  const navigateTab = (tab: MembersTabId, extra?: { memberId?: string; step?: "enroll" | "pay_now" }) => {
    const linked =
      tab === "enroll"
        ? enrollHref(extra?.memberId ?? "", extra?.step)
        : tab === "add"
          ? "/members/new"
          : LINKED_PAGES[tab];
    if (linked) {
      router.push(linked);
      return;
    }
    const next = new URLSearchParams();
    if (tab !== "directory") next.set("tab", tab);
    if (extra?.memberId) next.set("memberId", extra.memberId);
    if (extra?.step) next.set("step", extra.step);
    const qs = next.toString();
    router.push(qs ? `/members?${qs}` : "/members", { scroll: false });
  };

  const headerMeta = TAB_TITLES[activeTab];

  return (
    <div className="space-y-6">
      <PageHeader
        title={headerMeta.title}
        subtitle={headerMeta.subtitle}
        backHref={activeTab !== "directory" ? "/members" : undefined}
        relatedTo={
          activeTab === "issues"
            ? "/members?tab=issues"
            : isInactiveStatus(searchParams.get("status") ?? "")
              ? inactiveHref(null)
              : undefined
        }
        actions={activeTab === "directory" ? <div className="flex flex-wrap gap-2">{directoryActions}</div> : undefined}
      />

      <div className="space-y-5">
        <SecondaryNav
          menu={MEMBERS_MENU}
          basePath="/members"
          audience={{ role: effectiveRole, demo }}
          tab={rawTab}
          decorate={issuesBadge ? { issues: { badge: issuesBadge, badgeTone: "danger" } } : undefined}
          hrefFor={(item) =>
            scopedMemberId && item.id === "account"
              ? `/members?tab=account&memberId=${encodeURIComponent(scopedMemberId)}`
              : undefined
          }
        />

        {/* Main content */}
        <div className="@container w-full min-w-0 space-y-6">
          {activeTab === "directory" ? <>{directoryContent}</> : null}

          {linkedRedirect ? (
            <p className="text-sm text-[var(--color-text-secondary)]">Opening {TAB_TITLES[activeTab].title}…</p>
          ) : null}

          {activeTab === "account" ? (
            <MemberAccountPanel
              initialMemberId={scopedMemberId}
              onCollectForMember={(memId) => navigateTab("enroll", { memberId: memId, step: "pay_now" })}
            />
          ) : null}

          {activeTab === "issues" ? (
            <MemberIssuesPanel
              onCollectForMember={(memId) => navigateTab("enroll", { memberId: memId, step: "pay_now" })}
              onOpenAccount={(memId) => navigateTab("account", { memberId: memId })}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
