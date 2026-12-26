import Link from "next/link";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { isDemoMode } from "@/shared/config/mode";
import { useSession } from "@/shared/auth/session-context";
import { BranchList } from "../branch-list";

/** The branches this account can switch to. */
export function LocationsCard({
  branchBusy,
  setBranchBusy,
}: {
  branchBusy: boolean;
  setBranchBusy: (busy: boolean) => void;
}) {
  const demo = isDemoMode();
  const { user, branches, switchBranch } = useSession();

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Your branches</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Switch the active branch. Assign staff access under{" "}
            <Link href="/accounts" className="font-semibold text-[var(--color-accent-text)] hover:underline">
              Staff accounts
            </Link>
            .
          </p>
        </div>
        {!demo && branches.length > 0 ? <StatusBadge tone="neutral" label={`${branches.length} total`} /> : null}
      </div>

      {demo ? (
        <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
          Switching between branches runs in Server Mode.
        </p>
      ) : (
        <>
          <BranchList
            busy={branchBusy}
            onSwitch={async (id) => {
              setBranchBusy(true);
              try {
                await switchBranch(id);
              } finally {
                setBranchBusy(false);
              }
            }}
          />

          {user?.role === "owner" ? (
            <Button asChild variant="secondary">
              <Link href="/branches">Add, edit, close or compare branches</Link>
            </Button>
          ) : null}
        </>
      )}
    </Card>
  );
}
