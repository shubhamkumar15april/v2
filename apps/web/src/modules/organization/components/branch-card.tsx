"use client";

import React, { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { StatusBadge } from "@/shared/ui/status-badge";
import type { ManagedBranch } from "../api/branches";
import { BranchClosure } from "./branch-closure";
import { BranchDetailsForm } from "./branch-details-form";
import { BranchHistory } from "./branch-history";
import { BranchStaff } from "./branch-staff";

type Panel = "details" | "staff" | "history" | "closure";

/**
 * One branch and what the Owner can do with it. Changing it needs the page's Edit mode; its history is always there.
 * A panel's data is read when the panel opens.
 */
export function BranchCard({
  branch,
  lastOpen,
  editing,
  busy,
  onOpenDesk,
  onSaved,
  onStaffChanged,
}: {
  branch: ManagedBranch;
  lastOpen: boolean;
  editing: boolean;
  busy: boolean;
  onOpenDesk: () => void;
  onSaved: (message: string) => Promise<void>;
  onStaffChanged: () => Promise<void>;
}) {
  const [openPanel, setPanel] = useState<Panel | null>(null);
  const closed = branch.closedAt != null;
  const allPanels: { id: Panel; label: string }[] = [
    { id: "details", label: "Edit details" },
    { id: "staff", label: "Staff" },
    { id: "history", label: "History" },
    { id: "closure", label: closed ? "Reopen" : "Close branch" },
  ];
  const panels = allPanels.filter(({ id }) => editing || id === "history");
  const panel = panels.some(({ id }) => id === openPanel) ? openPanel : null;
  const panelId = `branch-${branch.id}-panel`;

  return (
    <Card className="space-y-4" role="group" aria-label={branch.name}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>{branch.name}</CardTitle>
            {branch.isCurrent ? <StatusBadge tone="active" label="You are here" /> : null}
            {closed ? <StatusBadge tone="neutral" label="Closed" /> : null}
          </div>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)] tabular-nums">
            {branch.activeMembers} members · {branch.staffCount} accounts · {branch.currency} · {branch.timeZone}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 @3xl:justify-end">
          {panels.map(({ id, label }) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={panel === id ? "secondary" : "ghost"}
              aria-expanded={panel === id}
              aria-controls={panel === id ? panelId : undefined}
              onClick={() => setPanel(panel === id ? null : id)}
            >
              {label}
            </Button>
          ))}
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onOpenDesk}>
            Open gym desk
            <span className="sr-only"> of {branch.name}</span>
          </Button>
        </div>
      </div>
      {panel ? (
        <div id={panelId} className="border-t border-[var(--color-border)] pt-4">
          {/* A new version means the branch was saved: start the forms again from what is stored. */}
          {panel === "details" ? <BranchDetailsForm key={branch.version} branch={branch} onSaved={onSaved} /> : null}
          {panel === "staff" ? <BranchStaff branch={branch} onChanged={onStaffChanged} /> : null}
          {panel === "history" ? <BranchHistory branch={branch} /> : null}
          {panel === "closure" ? (
            <BranchClosure key={branch.version} branch={branch} lastOpen={lastOpen} onSaved={onSaved} />
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
