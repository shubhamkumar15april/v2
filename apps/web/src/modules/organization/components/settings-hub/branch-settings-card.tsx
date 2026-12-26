import Link from "next/link";
import { Card, CardTitle } from "@/shared/ui/card";
import { WholeNumberInput } from "@/shared/ui/whole-number-input";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { isDemoMode } from "@/shared/config/mode";
import { useSession } from "@/shared/auth/session-context";
import { EditModeSwitch } from "@/shared/ui/edit-mode";
import { OwnerStepUpFields } from "@/shared/ui/owner-step-up-fields";
import { BranchInvoiceProfileFields, DemoBranchInvoiceProfileForm } from "../branch-invoice-profile-fields";
import { MONTHS } from "./model";
import type { BranchSettingsForm } from "./use-branch-settings-form";

/** The branch's identity, policies and invoice details. */
export function BranchSettingsCard({
  form,
  effectiveRole,
}: {
  form: BranchSettingsForm;
  effectiveRole: string | null;
}) {
  const demo = isDemoMode();
  const { user } = useSession();
  const {
    data,
    name,
    setName,
    timeZone,
    setTimeZone,
    currency,
    setCurrency,
    defaultCountryCode,
    setDefaultCountryCode,
    fyStartMonth,
    setFyStartMonth,
    policies,
    setPolicies,
    invoiceProfile,
    setInvoiceProfile,
    payeePassword,
    setPayeePassword,
    payeeCode,
    setPayeeCode,
    error,
    savingSettings,
    editMode,
    confirmPayee,
    handleSave,
  } = form;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Branch identity &amp; operational rules</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Configure timezone, currency, and attendance/renewal policy windows for the active branch.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data ? <StatusBadge tone="active" label={`v${data.branch.version}`} /> : null}
          {effectiveRole === "owner" && (demo || data) ? <EditModeSwitch mode={editMode} /> : null}
        </div>
      </div>

      {demo ? (
        <div className="space-y-3">
          <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
            Branch timezone, currency, and operational policies are server-managed in Server Mode. Use{" "}
            <Link href="/settings/appearance" className="font-semibold text-[var(--color-accent-text)] hover:underline">
              Appearance &amp; Menu
            </Link>{" "}
            to customize your workspace in Demo Mode.
          </p>
          <DemoBranchInvoiceProfileForm canEdit={effectiveRole === "owner"} editing={editMode.on} />
        </div>
      ) : !data && !error ? (
        <div role="status" className="space-y-3" aria-busy="true" aria-label="Loading branch settings">
          <div className="h-11 animate-pulse rounded-md bg-[var(--color-bg-subtle)]" />
          <div className="grid gap-3 @xl:grid-cols-2">
            <div className="h-11 animate-pulse rounded-md bg-[var(--color-bg-subtle)]" />
            <div className="h-11 animate-pulse rounded-md bg-[var(--color-bg-subtle)]" />
          </div>
          <div className="h-36 animate-pulse rounded-xl bg-[var(--color-bg-subtle)]" />
        </div>
      ) : (
        <form onSubmit={handleSave} onChange={editMode.markDirty} className="space-y-4">
          <fieldset disabled={!editMode.on} className="space-y-4">
            <div className="grid gap-3 @xl:grid-cols-2">
              <div className="@xl:col-span-2">
                <label htmlFor="set-name" className="mb-1 block text-xs font-medium">
                  Branch name
                </label>
                <input
                  id="set-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={user?.role !== "owner"}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="set-tz" className="mb-1 block text-xs font-medium">
                  IANA time zone
                </label>
                <input
                  id="set-tz"
                  value={timeZone}
                  onChange={(e) => setTimeZone(e.target.value)}
                  disabled={user?.role !== "owner"}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="set-cc" className="mb-1 block text-xs font-medium">
                  Default country code
                </label>
                <input
                  id="set-cc"
                  value={defaultCountryCode}
                  onChange={(e) => setDefaultCountryCode(e.target.value)}
                  disabled={user?.role !== "owner"}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="set-curr" className="mb-1 block text-xs font-medium">
                  Currency (3-letter ISO)
                </label>
                <input
                  id="set-curr"
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  disabled={user?.role !== "owner"}
                  className="field w-full uppercase"
                />
              </div>
              <div>
                <label htmlFor="set-fy" className="mb-1 block text-xs font-medium">
                  Financial year start month
                </label>
                <select
                  id="set-fy"
                  value={fyStartMonth}
                  onChange={(e) => setFyStartMonth(Number(e.target.value))}
                  disabled={user?.role !== "owner"}
                  className="field w-full"
                >
                  {MONTHS.map((m, idx) => (
                    <option key={m} value={idx + 1}>
                      {idx + 1} — {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-4">
              <p className="text-xs font-semibold text-[var(--color-text-primary)]">Gym Policy Rules</p>
              <div className="grid gap-3 @xl:grid-cols-2">
                <div>
                  <label htmlFor="pol-grace" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                    Membership grace days
                  </label>
                  <WholeNumberInput
                    id="pol-grace"
                    unit="days"
                    value={String(policies.graceDays)}
                    disabled={user?.role !== "owner"}
                    onValueChange={(text) => setPolicies((p) => ({ ...p, graceDays: Math.min(60, Number(text)) }))}
                    className="field w-full"
                  />
                </div>
                <div>
                  <label htmlFor="pol-freeze" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                    Max freeze days / cycle
                  </label>
                  <WholeNumberInput
                    id="pol-freeze"
                    unit="days"
                    value={String(policies.maxFreezeDays)}
                    disabled={user?.role !== "owner"}
                    onValueChange={(text) => setPolicies((p) => ({ ...p, maxFreezeDays: Math.min(180, Number(text)) }))}
                    className="field w-full"
                  />
                </div>
                <div>
                  <label htmlFor="pol-dup" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                    Duplicate check-in cooldown (min)
                  </label>
                  <WholeNumberInput
                    id="pol-dup"
                    unit="min"
                    value={String(policies.duplicateCheckInMinutes)}
                    disabled={user?.role !== "owner"}
                    onValueChange={(text) =>
                      setPolicies((p) => ({ ...p, duplicateCheckInMinutes: Math.min(1440, Number(text)) }))
                    }
                    className="field w-full"
                  />
                </div>
                <div>
                  <label htmlFor="pol-renew" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                    Default renewal window (days)
                  </label>
                  <WholeNumberInput
                    id="pol-renew"
                    unit="days"
                    value={policies.renewalWindowDays === 0 ? "" : String(policies.renewalWindowDays)}
                    disabled={user?.role !== "owner"}
                    onValueChange={(text) =>
                      setPolicies((p) => ({ ...p, renewalWindowDays: Math.min(90, Number(text)) }))
                    }
                    onBlur={() => setPolicies((p) => ({ ...p, renewalWindowDays: p.renewalWindowDays || 14 }))}
                    className="field w-full"
                  />
                </div>
                <div>
                  <label htmlFor="pol-book" className="mb-1 block text-xs text-[var(--color-text-secondary)]">
                    Class booking horizon (days)
                  </label>
                  <WholeNumberInput
                    id="pol-book"
                    unit="days"
                    value={policies.bookingWindowDays === 0 ? "" : String(policies.bookingWindowDays)}
                    disabled={user?.role !== "owner"}
                    onValueChange={(text) =>
                      setPolicies((p) => ({ ...p, bookingWindowDays: Math.min(90, Number(text)) }))
                    }
                    onBlur={() => setPolicies((p) => ({ ...p, bookingWindowDays: p.bookingWindowDays || 14 }))}
                    className="field w-full"
                  />
                </div>
              </div>
            </div>

            <BranchInvoiceProfileFields
              value={invoiceProfile}
              onChange={setInvoiceProfile}
              disabled={user?.role !== "owner"}
            />

            {confirmPayee && user?.role === "owner" ? (
              <div className="space-y-2 rounded-xl border border-[var(--color-border-strong)] p-4">
                <p className="text-xs text-[var(--color-text-secondary)]">
                  You are changing who receives UPI payments at this branch. Confirm with your own password.
                </p>
                <OwnerStepUpFields
                  idPrefix="set-payee"
                  passwordLabel="Your current password"
                  password={payeePassword}
                  totp={payeeCode}
                  onPasswordChange={setPayeePassword}
                  onTotpChange={setPayeeCode}
                  disabled={savingSettings}
                />
              </div>
            ) : null}
          </fieldset>
          {user?.role !== "owner" ? (
            <p className="text-xs text-[var(--color-text-secondary)]">Only Owners can modify branch settings.</p>
          ) : editMode.on ? (
            <Button type="submit" loading={savingSettings}>
              Save branch settings &amp; policies
            </Button>
          ) : (
            <p className="text-xs text-[var(--color-text-secondary)]">Turn on Edit mode to change these settings.</p>
          )}
        </form>
      )}
    </Card>
  );
}
