import React from "react";
import Link from "next/link";
import { Button } from "@/shared/ui";
import { joinHref } from "../screens/join/join-flow";

/** The next step for a member without a running plan: renew the one that ended, or enroll again. Desk only. */
export function LapsedMemberAction({ memberId, status }: { memberId: string; status: string }) {
  const action =
    status === "expired"
      ? { label: "Renew", href: `/members/view?id=${encodeURIComponent(memberId)}#renew` }
      : status === "none" || status === "inactive"
        ? { label: "Re-enroll", href: joinHref("plan", { memberId }) }
        : null;
  if (!action) return null;
  return (
    <Button asChild size="sm" variant="secondary">
      <Link href={action.href} className="whitespace-nowrap">
        {action.label}
      </Link>
    </Button>
  );
}
