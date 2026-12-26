"use client";

// Account tab of the Members workspace: pick a member, then work on their full profile in place (the same view as
// /members/view), instead of a reduced copy with a link out (audit F-21).
import React, { useState } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { EmbeddedScreen } from "@/shared/layout/page-header";
import { isDemoMode } from "@/shared/config/mode";
import { MemberCombobox } from "../member-combobox";
import { DemoMemberDetailView } from "../../screens/member-detail/demo-view";
import { ServerMemberDetailView } from "../../screens/member-detail/server-view";

export function MemberAccountPanel({
  initialMemberId = "",
  onCollectForMember,
}: {
  initialMemberId?: string;
  onCollectForMember: (memberId: string) => void;
}) {
  const [selectedId, setSelectedId] = useState(initialMemberId);
  const demo = isDemoMode();

  return (
    <div className="space-y-5">
      <Card className="no-print space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <CardTitle>Member account</CardTitle>
          {selectedId ? (
            <Button type="button" size="sm" onClick={() => onCollectForMember(selectedId)}>
              Enroll / Collect fee
            </Button>
          ) : null}
        </div>
        <MemberCombobox id="hub-account-member" label="Select member" value={selectedId} onChange={setSelectedId} />
      </Card>

      {selectedId ? (
        <EmbeddedScreen key={selectedId}>
          {demo ? <DemoMemberDetailView id={selectedId} /> : <ServerMemberDetailView id={selectedId} />}
        </EmbeddedScreen>
      ) : (
        <p className="text-sm text-[var(--color-text-secondary)]">
          Select a member to see their profile, memberships, invoices, payments and history.
        </p>
      )}
    </div>
  );
}
