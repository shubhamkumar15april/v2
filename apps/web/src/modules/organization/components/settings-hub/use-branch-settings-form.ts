import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { isDemoMode } from "@/shared/config/mode";
import { useSession, ApiProblemError } from "@/shared/auth/session-context";
import { useEditMode } from "@/shared/ui/edit-mode";
import { ownerStepUp } from "@/shared/ui/owner-step-up-fields";
import { getSettings, updateSettings } from "../../api/settings";
import {
  invoiceProfileFrom,
  upiPayeeChanged,
  upiVpaError,
  type BranchInvoiceProfile,
} from "../branch-invoice-profile-fields";
import { DEFAULT_POLICIES, parsePoliciesJson, type BranchPolicyFields, type SettingsPayload } from "./model";

/** The branch form's state. The hub holds it, so what was typed stays while another section is open. */
export function useBranchSettingsForm(isOwnerOrManager: boolean) {
  const demo = isDemoMode();
  const { authenticated, branchId, apiFetch, refreshSession, refreshBranches } = useSession();

  const [data, setData] = useState<SettingsPayload | null>(null);
  const [name, setName] = useState("");
  const [timeZone, setTimeZone] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [defaultCountryCode, setDefaultCountryCode] = useState("");
  const [fyStartMonth, setFyStartMonth] = useState<number>(4);
  const [policies, setPolicies] = useState<BranchPolicyFields>(DEFAULT_POLICIES);
  const [invoiceProfile, setInvoiceProfile] = useState<BranchInvoiceProfile>(() => invoiceProfileFrom(null));
  const [payeePassword, setPayeePassword] = useState("");
  const [payeeCode, setPayeeCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  /** Fills the branch form with what is stored. */
  const showSaved = useCallback((stored: SettingsPayload) => {
    setName(stored.branch.name);
    setTimeZone(stored.branch.timeZone);
    setCurrency(stored.branch.currency);
    setDefaultCountryCode(stored.branch.defaultCountryCode);
    setFyStartMonth(stored.branch.financialYearStartMonth);
    setPolicies(parsePoliciesJson(stored.policiesJson));
    setInvoiceProfile(invoiceProfileFrom(stored.branch));
  }, []);
  // Turning Edit mode off drops what was typed, so the form goes back to the stored values.
  const editMode = useEditMode(false, () => data && showSaved(data));

  // GET /settings is Owner/Manager only; other roles see just their personal sections.
  useEffect(() => {
    if (demo || !authenticated || !isOwnerOrManager) return;
    let active = true;
    void getSettings(apiFetch)
      .then((res) => {
        if (!active) return;
        setData(res);
        showSaved(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load settings.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, isOwnerOrManager, showSaved]);

  // The server asks for the Owner's password when who receives UPI payments changes; ask for it before saving.
  const confirmPayee = data !== null && upiPayeeChanged(data.branch, invoiceProfile);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || savingSettings) return;
    const vpaProblem = upiVpaError(invoiceProfile.upiVpa);
    if (vpaProblem) {
      setError(vpaProblem);
      return;
    }
    if (confirmPayee && !payeePassword) {
      setError("Enter your current password to change the UPI ID or payee name.");
      return;
    }
    setError(null);
    setSaved(null);
    setSavingSettings(true);
    const clampedPolicies: BranchPolicyFields = {
      graceDays: Math.min(60, Math.max(0, policies.graceDays || 0)),
      maxFreezeDays: Math.min(180, Math.max(0, policies.maxFreezeDays || 0)),
      duplicateCheckInMinutes: Math.min(1440, Math.max(0, policies.duplicateCheckInMinutes || 0)),
      renewalWindowDays: Math.min(90, Math.max(1, policies.renewalWindowDays || 14)),
      bookingWindowDays: Math.min(90, Math.max(1, policies.bookingWindowDays || 14)),
    };
    const finalPoliciesJson = JSON.stringify(clampedPolicies);
    try {
      const refreshed = await updateSettings(
        apiFetch,
        data.branch.version,
        {
          name: name.trim(),
          timeZone: timeZone.trim(),
          currency: currency.trim().toUpperCase(),
          defaultCountryCode: defaultCountryCode.trim(),
          financialYearStartMonth: fyStartMonth,
          policiesJson: finalPoliciesJson,
          address: invoiceProfile.address.trim(),
          upiVpa: invoiceProfile.upiVpa.trim(),
          upiPayeeName: invoiceProfile.upiPayeeName.trim(),
        },
        confirmPayee ? ownerStepUp(payeePassword, payeeCode) : undefined,
      );
      setData(refreshed);
      editMode.finish();
      showSaved(refreshed);
      await Promise.all([refreshSession(), refreshBranches()]);
      setSaved("Branch settings and policies saved cleanly. Historical attendance dates remain unchanged.");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to save settings.");
    } finally {
      setPayeePassword("");
      setPayeeCode("");
      setSavingSettings(false);
    }
  };

  return {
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
    saved,
    savingSettings,
    editMode,
    confirmPayee,
    handleSave,
  };
}

export type BranchSettingsForm = ReturnType<typeof useBranchSettingsForm>;
