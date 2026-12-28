import Link from "next/link";
import { Card, CardTitle } from "@/shared/ui/card";
import { WholeNumberInput } from "@/shared/ui/whole-number-input";
import { Button } from "@/shared/ui/button";
import { CurrencySelect, TimeZoneSelect } from "@/shared/ui/region-selects";
import { isDemoMode } from "@/shared/config/mode";
import { useSession } from "@/shared/auth/session-context";
import { EditModeSwitch } from "@/shared/ui/edit-mode";
import { OwnerStepUpFields } from "@/shared/ui/owner-step-up-fields";
import { BranchInvoiceProfileFields, DemoBranchInvoiceProfileForm } from "../branch-invoice-profile-fields";
import { DEFAULT_POLICIES, MONTHS, POLICY_RULES } from "./model";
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
          <CardTitle>Branch details &amp; gym rules</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            They apply to the branch you are working in now, and to everyone who works there.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {effectiveRole === "owner" && (demo || data) ? <EditModeSwitch mode={editMode} /> : null}
        </div>
      </div>

      {isDemoMode() ? (
        <div className="space-y-3">
          <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs text-[var(--color-text-secondary)]">
            The time zone, currency and gym rules are fixed in Demo Mode. Use{" "}
            <Link href="/settings/appearance" className="font-semibold text-[var(--color-accent-text)] hover:underline">
              Appearance &amp; Menu
            </Link>{" "}
            to change how Forge looks.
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
                  Time zone
                </label>
                <TimeZoneSelect
                  id="set-tz"
                  value={timeZone}
                  onValueChange={setTimeZone}
                  disabled={user?.role !== "owner"}
                  className="field w-full"
                />
                {data && timeZone !== data.branch.timeZone ? (
                  <p role="status" className="mt-1 text-xs font-medium text-[var(--color-warning-text)]">
                    Each new day will start at midnight in this zone. Check-ins already recorded keep their day, but
                    report totals of past days may need to be worked out again: tell whoever runs Forge for you.
                  </p>
                ) : null}
              </div>
              <div>
                <label htmlFor="set-cc" className="mb-1 block text-xs font-medium">
                  Country code for phone numbers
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
                  Currency
                </label>
                <CurrencySelect
                  id="set-curr"
                  value={currency}
                  onValueChange={setCurrency}
                  disabled={user?.role !== "owner"}
                  aria-describedby="set-curr-hint"
                  className="field w-full"
                />
                <p id="set-curr-hint" className="mt-1 text-xs text-[var(--color-text-secondary)]">
                  It cannot change once the branch has an invoice or a payment.
                </p>
              </div>
              <div>
                <label htmlFor="set-fy" className="mb-1 block text-xs font-medium">
                  Financial year starts in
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
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/70 p-4">
              <p className="text-sm font-semibold text-[var(--color-text-primary)]">Gym rules</p>
              <div className="grid gap-4 @xl:grid-cols-2">
                {POLICY_RULES.map((rule) => (
                  <div key={rule.key}>
                    <label htmlFor={rule.id} className="mb-1 block text-xs font-medium">
                      {rule.label}
                    </label>
                    <WholeNumberInput
                      id={rule.id}
                      unit={rule.unit}
                      value={policies[rule.key] < rule.min ? "" : String(policies[rule.key])}
                      disabled={user?.role !== "owner"}
                      aria-describedby={`${rule.id}-hint`}
                      onValueChange={(text) =>
                        setPolicies((p) => ({ ...p, [rule.key]: Math.min(rule.max, Number(text)) }))
                      }
                      onBlur={() =>
                        setPolicies((p) =>
                          p[rule.key] < rule.min ? { ...p, [rule.key]: DEFAULT_POLICIES[rule.key] } : p,
                        )
                      }
                      className="field w-full"
                    />
                    <p id={`${rule.id}-hint`} className="mt-1 text-xs text-[var(--color-text-secondary)]">
                      {rule.hint} Up to {rule.max}.
                    </p>
                  </div>
                ))}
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
            <p className="text-xs text-[var(--color-text-secondary)]">Only an Owner can change these settings.</p>
          ) : editMode.on ? (
            <Button type="submit" loading={savingSettings}>
              Save branch settings
            </Button>
          ) : (
            <p className="text-xs text-[var(--color-text-secondary)]">Turn on Edit mode to change these settings.</p>
          )}
        </form>
      )}
    </Card>
  );
}
