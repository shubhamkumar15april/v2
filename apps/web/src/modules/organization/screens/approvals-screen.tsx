"use client";

import React, { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { listApprovals } from "@/shared/api/approvals";
import { useApiPages } from "@/shared/api/use-api-read";
import { DemoData } from "@/shared/auth/demo-data";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";
import { EmptyState } from "@/shared/ui/empty-state";
import { LoadMore } from "@/shared/ui/list-footer";
import { Notice } from "@/shared/ui/notice";
import { ReadSection } from "@/shared/ui/read-section";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { ApprovalList } from "../components/approval-list";
import { InvitationLink } from "../components/roles/invitation-list";

type Shown = "waiting" | "decided";
const VIEWS: readonly { value: Shown; label: string }[] = [
  { value: "waiting", label: "Waiting" },
  { value: "decided", label: "Decided" },
];

function ApprovalsView() {
  const [shown, setShown] = useState<Shown>("waiting");
  const [saved, setSaved] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [invited, setInvited] = useState<React.ComponentProps<typeof InvitationLink> | null>(null);
  const approvals = useApiPages(
    `approvals:${shown}`,
    (apiFetch, cursor: string | null) => listApprovals(apiFetch, shown, cursor),
    "The approvals could not be loaded.",
  );
  return (
    <div className="space-y-6">
      <PageHeader title="Approvals" subtitle="What waits for a second person" />
      <Notice tone="success">{saved}</Notice>
      <Notice tone="error">{problem}</Notice>
      {invited ? <InvitationLink {...invited} /> : null}
      <Card className="space-y-4">
        <SegmentedControl label="Show" value={shown} options={VIEWS} onChange={setShown} />
        <ReadSection read={approvals} label="approvals" rows={4} placeholderClassName="min-h-40">
          {() =>
            approvals.items.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title={shown === "waiting" ? "Nothing waits for approval" : "Nothing has been decided yet"}
                description="The Organization Head sets what needs a second person under Settings, Roles & assignments."
              />
            ) : (
              <>
                <ApprovalList
                  items={approvals.items}
                  onProblem={(message) => {
                    setSaved(null);
                    setProblem(message);
                  }}
                  onDecided={async (message, invitation) => {
                    setProblem(null);
                    setSaved(message);
                    if (invitation) {
                      const { displayName: name, email } = invitation.invitation;
                      setInvited({ name, email, token: invitation.token, emailed: invitation.emailed });
                    }
                    await approvals.reload();
                  }}
                />
                <LoadMore read={approvals} label="Load more approvals" />
              </>
            )
          }
        </ReadSection>
      </Card>
    </div>
  );
}

export default function ApprovalsScreen() {
  return (
    <DemoData>
      <ApprovalsView />
    </DemoData>
  );
}
