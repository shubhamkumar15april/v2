"use client";

import React, { useState } from "react";
import { useSession } from "@/shared/auth/session-context";
import { isMajorAmount, majorAmountRule, majorToMinor, minorToMajorInput } from "@/shared/lib/money";
import { ConfirmedForm } from "@/shared/ui/confirmed-form";
import { fieldClass } from "@/shared/ui/notice";
import { LIMIT_KINDS, changeRules, currenciesOf, limitsOf, type LimitKind, type Organization } from "../../api/roles";

type Amounts = Readonly<Record<string, string>>;
const keyOf = (kind: LimitKind, currency: string) => `${kind}:${currency}`;

function Rule({
  id,
  title,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  title: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
      <input
        type="checkbox"
        className="mt-1"
        checked={checked}
        disabled={disabled}
        aria-describedby={id}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="block font-medium">{title}</span>
        <span id={id} className="block text-xs text-[var(--color-text-secondary)]">
          {hint}
        </span>
      </span>
    </label>
  );
}

/** The rules the Organization Head sets for everybody: two-step sign-in, and what needs a second person. */
export function SafetyRulesForm({
  organization,
  onClose,
  onSaved,
}: {
  organization: Organization;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const { apiFetch, mfa } = useSession();
  const currencies = currenciesOf(organization);
  const [requireTwoStep, setRequireTwoStep] = useState(organization.requireTwoStep);
  const [approveNewOwners, setApproveNewOwners] = useState(organization.approveNewOwners);
  const [limited, setLimited] = useState<ReadonlySet<LimitKind>>(
    () => new Set(organization.limits.map((limit) => limit.kind)),
  );
  const [amounts, setAmounts] = useState<Amounts>(() =>
    Object.fromEntries(
      organization.limits.map(({ kind, currency, aboveMinor }) => [
        keyOf(kind, currency),
        minorToMajorInput(aboveMinor, currency),
      ]),
    ),
  );
  const kinds = LIMIT_KINDS.filter(({ kind }) => limited.has(kind)).map(({ kind }) => kind);
  const amountOf = (kind: LimitKind, currency: string) => (amounts[keyOf(kind, currency)] ?? "").trim();
  const complete = kinds.every((kind) => currencies.every((c) => isMajorAmount(amountOf(kind, c), c)));
  const mayRequire = organization.requireTwoStep || mfa?.mfaEnabled === true;
  const without = organization.withoutTwoStep;
  return (
    <ConfirmedForm
      idPrefix="safety-rules"
      title="Safety rules"
      description="They apply to the whole organization from the next click."
      submitLabel="Save the rules"
      disabled={!complete}
      onClose={onClose}
      onSubmit={async (stepUp) => {
        const limits = kinds.flatMap((kind) =>
          currencies.map((currency) => ({
            kind,
            currency,
            aboveMinor: majorToMinor(amountOf(kind, currency), currency),
          })),
        );
        await changeRules(apiFetch, organization.version, { requireTwoStep, approveNewOwners, limits }, stepUp);
        await onSaved("Saved the safety rules.");
      }}
    >
      <Rule
        id="safety-two-step"
        title="Require two-step sign-in"
        hint={
          (mayRequire
            ? "For the Organization Head, Owners and Managers. Whoever has not set it up can only open My account until they do."
            : "Set up two-step sign-in in My account first.") +
          (without > 0 ? ` ${without === 1 ? "1 person has" : `${without} people have`} not set it up yet.` : "")
        }
        checked={requireTwoStep}
        disabled={!mayRequire}
        onChange={setRequireTwoStep}
      />
      <Rule
        id="safety-owners"
        title="A second person approves a new Owner"
        hint="Also a new Organization Head. Another Owner of the whole organization, or another Head, has to approve."
        checked={approveNewOwners}
        onChange={setApproveNewOwners}
      />
      <fieldset className="space-y-3 border-t border-[var(--color-border)] pt-4">
        <legend className="sr-only">Limits</legend>
        <p className="text-xs text-[var(--color-text-secondary)]">
          Above a limit, a second person approves. It counts what one person did alone in the last 24 hours in all
          branches, so splitting an amount does not get around it. 0 means that every one needs two people.
        </p>
        {LIMIT_KINDS.map(({ kind, title, hint }) => (
          <div key={kind} className="space-y-2">
            <Rule
              id={`safety-${kind}`}
              title={title}
              hint={hint}
              checked={limited.has(kind)}
              onChange={(on) => {
                const next = new Set(limited);
                if (on) next.add(kind);
                else next.delete(kind);
                setLimited(next);
              }}
            />
            {limited.has(kind) ? (
              <div className="ml-7 grid gap-2 sm:grid-cols-2">
                {currencies.map((currency) => {
                  const value = amounts[keyOf(kind, currency)] ?? "";
                  const wrong = Boolean(value) && !isMajorAmount(value.trim(), currency);
                  const id = `safety-${kind}-${currency}`;
                  return (
                    <div key={currency}>
                      <label htmlFor={id} className="mb-1 block text-xs font-medium">
                        {title}: one person alone up to ({currency})
                      </label>
                      <input
                        id={id}
                        inputMode="decimal"
                        value={value}
                        aria-invalid={wrong}
                        aria-describedby={wrong ? `${id}-problem` : undefined}
                        onChange={(e) => setAmounts({ ...amounts, [keyOf(kind, currency)]: e.target.value })}
                        className={fieldClass}
                      />
                      {wrong ? (
                        <p id={`${id}-problem`} className="mt-1 text-xs text-[var(--color-danger-text)]">
                          {majorAmountRule(currency)}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        ))}
      </fieldset>
    </ConfirmedForm>
  );
}

/** The limits in a few words for the organization's card. */
export function LimitSummary({ organization }: { organization: Organization }) {
  const limits = limitsOf(organization);
  if (!limits.length) return <>Nothing needs a second person.</>;
  return (
    <ul>
      {limits.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
