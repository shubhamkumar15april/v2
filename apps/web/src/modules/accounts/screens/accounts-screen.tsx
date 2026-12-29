"use client";

import { useCan } from "@/shared/auth/access";
import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { EditModeSwitch, useEditMode } from "@/shared/ui/edit-mode";
import { RecordFieldsForm } from "@/shared/ui/record-fields-form";
import { Card, CardTitle } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { StatusBadge } from "@/shared/ui/status-badge";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { ViewCustomizer } from "@/shared/layout/section-customizer";
import { ApiProblemError, useSession } from "@/shared/auth/session-context";
import { useCustomization } from "@/shared/customization/preferences";
import { useBranchTimeZone } from "@/shared/lib/use-branch-time-zone";
import { formatDateTime, formatStatus } from "@/shared/lib/format";
import { TemporaryPasswordNote } from "../components/temporary-password-note";
import {
  createUser,
  listUserSessions,
  listUsers,
  resetUserMfa,
  renameUser,
  resetUserPassword,
  revokeUserSession,
  setUserBranches,
  setUserEnabled,
  setUserRole,
  type UserRow,
  type UserSession as SessionRow,
} from "../api/users";
import { RequiredMark } from "@/shared/ui/required-mark";
import { OwnerStepUpFields, ownerStepUp, type OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";
import { StepUpPanel } from "@/shared/ui/step-up-panel";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { DemoData } from "@/shared/auth/demo-data";
import { Notice } from "@/shared/ui/notice";
import { FormSheet } from "@/shared/ui/form-sheet";
import { Plus } from "lucide-react";
import { TableRegion } from "@/shared/ui/table-region";
import { ListFooter } from "@/shared/ui/list-footer";
import { NoMatches } from "@/shared/ui/empty-state";
import { FilterBar, SearchField } from "@/shared/ui/filter-bar";
import { Toast } from "@/shared/ui/toast";
import { SkeletonRows } from "@/shared/ui/skeleton";

/** The roles an account can be moved to. Trainer and member logins belong to a profile, so they are created instead. */
const ROLE_LABELS: Record<string, string> = { owner: "Owner", manager: "Manager", reception: "Reception" };

function AccountsView() {
  const { user: currentUser, branchId, branches, apiFetch, authenticated } = useSession();
  const timeZone = useBranchTimeZone();
  const { prefs } = useCustomization();
  const accView = prefs.views.accounts;
  const [users, setUsers] = useState<UserRow[]>([]);
  /** The first answer is in; until then nothing may be called empty. */
  const [loaded, setLoaded] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [scopeOverride, setScopeOverride] = useState<boolean | null>(null);
  const scopeAll = scopeOverride ?? accView.defaultFilter === "all";
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("reception");
  const [createBranchIds, setCreateBranchIds] = useState<string[]>([]);
  const [editingBranchUser, setEditingBranchUser] = useState<UserRow | null>(null);
  const [editBranchIds, setEditBranchIds] = useState<string[]>([]);
  const [revealedPassword, setRevealedPassword] = useState<{
    label: string;
    password: string;
    worksUntil: string | null;
  } | null>(null);
  const [selectedSessionsUser, setSelectedSessionsUser] = useState<UserRow | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [submittingCreate, setSubmittingCreate] = useState(false);
  const [savingBranches, setSavingBranches] = useState(false);
  const [busyUserActionId, setBusyUserActionId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    { kind: "toggle_status"; user: UserRow } | { kind: "revoke_session"; userId: string; sessionId: string } | null
  >(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Account changes are confirmed with the signed-in person's own password.
  const [stepUpAction, setStepUpAction] = useState<
    { kind: "password" | "mfa"; user: UserRow } | { kind: "role"; user: UserRow; role: string } | null
  >(null);
  const [createPassword, setCreatePassword] = useState("");
  const [createCode, setCreateCode] = useState("");
  const [branchPassword, setBranchPassword] = useState("");
  const [branchCode, setBranchCode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const editMode = useEditMode();
  const can = useCan();

  const branchNameById = React.useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadUsers = useCallback(
    async (allBranches = scopeAll) => {
      if (!authenticated) return;
      try {
        const data = await listUsers(apiFetch, {
          limit: accView.pageSize,
          allBranches: allBranches && can("accounts.branches"),
          q: debouncedSearch,
        });
        setUsers(data.items);
        setNextCursor(data.nextCursor ?? null);
      } catch (err) {
        setError(err instanceof ApiProblemError ? err.message : "Failed to load accounts.");
      }
    },
    [accView.pageSize, apiFetch, authenticated, can, debouncedSearch, scopeAll],
  );

  const loadMoreUsers = async () => {
    if (!nextCursor || loadingMore || !authenticated) return;
    setLoadingMore(true);
    try {
      const data = await listUsers(apiFetch, {
        limit: accView.pageSize,
        cursor: nextCursor,
        allBranches: scopeAll && can("accounts.branches"),
        q: debouncedSearch,
      });
      setUsers((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more accounts.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    let active = true;
    if (authenticated) {
      void listUsers(apiFetch, {
        limit: accView.pageSize,
        allBranches: scopeAll && can("accounts.branches"),
        q: debouncedSearch,
      })
        .then((data) => {
          if (!active) return;
          setUsers(data.items);
          setLoaded(true);
          setNextCursor(data.nextCursor ?? null);
        })
        .catch((err) => {
          if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load accounts.");
        });
    }
    return () => {
      active = false;
    };
  }, [accView.pageSize, apiFetch, authenticated, can, debouncedSearch, scopeAll]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingCreate) return;
    setError(null);
    setRevealedPassword(null);
    setSubmittingCreate(true);
    try {
      const assignedIds = createBranchIds.length > 0 ? createBranchIds : branchId ? [branchId] : undefined;
      const data = await createUser(apiFetch, {
        email: email.trim(),
        displayName: displayName.trim(),
        role,
        memberId: null,
        trainerId: null,
        branchIds: assignedIds,
        ...ownerStepUp(createPassword, createCode),
      });
      setRevealedPassword({
        label: `${email.trim()} (${role})`,
        password: data.temporaryPassword,
        worksUntil: data.temporaryPasswordExpiresAt,
      });
      setEmail("");
      setDisplayName("");
      setCreateBranchIds([]);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create account.");
    } finally {
      setCreatePassword("");
      setCreateCode("");
      setSubmittingCreate(false);
    }
  };

  const handleSaveUserBranches = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranchUser || editBranchIds.length === 0 || savingBranches) return;
    setError(null);
    setSavingBranches(true);
    try {
      await setUserBranches(apiFetch, editingBranchUser, editBranchIds, ownerStepUp(branchPassword, branchCode));
      setEditingBranchUser(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update branch access.");
    } finally {
      setBranchPassword("");
      setBranchCode("");
      setSavingBranches(false);
    }
  };

  const handleToggleStatus = async (u: UserRow) => {
    setError(null);
    setBusyUserActionId(u.id);
    try {
      await setUserEnabled(apiFetch, u, u.status !== "active");
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update account status.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  const handleResetPassword = async (u: UserRow, stepUp: OwnerStepUpInput) => {
    setError(null);
    setNotice(null);
    try {
      const reset = await resetUserPassword(apiFetch, u.id, stepUp);
      setRevealedPassword({
        label: `Password reset for ${u.displayName}`,
        password: reset.temporaryPassword,
        worksUntil: reset.temporaryPasswordExpiresAt,
      });
      setStepUpAction(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to reset password.");
    }
  };

  const handleChangeRole = async (u: UserRow, nextRole: string, stepUp: OwnerStepUpInput) => {
    setError(null);
    setNotice(null);
    try {
      await setUserRole(apiFetch, u, nextRole, stepUp);
      setNotice(`${u.displayName} is now ${ROLE_LABELS[nextRole]}. They were signed out and sign in again.`);
      setStepUpAction(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to change the role.");
    }
  };

  const handleResetMfa = async (u: UserRow, stepUp: OwnerStepUpInput) => {
    setError(null);
    setNotice(null);
    try {
      await resetUserMfa(apiFetch, u.id, stepUp);
      setNotice(
        `Two-factor authentication was reset for ${u.displayName}. Their sessions were signed out; they can enroll again from Settings.`,
      );
      setStepUpAction(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to reset two-factor authentication.");
    }
  };

  const handleLoadSessions = async (u: UserRow) => {
    setError(null);
    setBusyUserActionId(u.id);
    try {
      const items = await listUserSessions(apiFetch, u.id);
      setSelectedSessionsUser(u);
      setSessions(items);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load user sessions.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  const handleRevokeSession = async (userId: string, sessionId: string) => {
    setError(null);
    setBusyUserActionId(sessionId);
    try {
      await revokeUserSession(apiFetch, userId, sessionId);
      if (selectedSessionsUser) await handleLoadSessions(selectedSessionsUser);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to revoke session.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  const showRole = !accView.hiddenColumns.includes("role");
  const showBranches = !accView.hiddenColumns.includes("branches");
  const showStatus = !accView.hiddenColumns.includes("status");
  // With Edit mode off only the Sessions button is left in the column.
  const showActions = !accView.hiddenColumns.includes("actions") && (editMode.on || can("accounts.security"));
  const cellPad = accView.density === "compact" ? "py-1.5" : "";
  const displayedUsers = users;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Staff accounts"
        subtitle="Add staff, set their roles and sign them out of devices"
        actions={
          <>
            <EditModeSwitch mode={editMode} />
            <Button
              type="button"
              onClick={() => {
                setError(null);
                setAdding(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add person
            </Button>
          </>
        }
      />

      {revealedPassword ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--color-info)]/40 bg-[var(--color-info-bg)] p-4 text-sm text-[var(--color-info-text)]"
        >
          <p className="font-semibold">One-time temporary password ({revealedPassword.label})</p>
          <p className="mt-1 font-mono text-base font-bold text-[var(--color-text-primary)]">
            {revealedPassword.password}
          </p>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
            Share securely once. The user must change it immediately upon sign-in.
            {revealedPassword.worksUntil
              ? ` It works until ${formatDateTime(revealedPassword.worksUntil, timeZone)}.`
              : null}
          </p>
        </div>
      ) : null}

      <Notice tone="error">{adding ? null : error}</Notice>
      <Toast onClose={() => setNotice(null)}>{notice}</Toast>

      <Card className="space-y-4">
        <CardTitle className="sr-only">{scopeAll ? "All organization users" : "Branch users"}</CardTitle>
        <FilterBar
          active={Boolean(searchQuery)}
          onClear={() => setSearchQuery("")}
          view={
            <ViewCustomizer
              sectionKey="accounts"
              title="Staff accounts"
              columns={[
                { id: "role", label: "Role" },
                { id: "branches", label: "Branches" },
                { id: "status", label: "Status" },
                { id: "actions", label: "Actions" },
              ]}
              filterOptions={
                can("accounts.branches") && branches.length > 1
                  ? [
                      { value: "branch", label: "Current branch" },
                      { value: "all", label: "All branches" },
                    ]
                  : undefined
              }
              onApplyFilter={(val) => setScopeOverride(val === "all")}
            />
          }
        >
          <SearchField
            label="Search accounts by name or email"
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search name or email…"
          />
          {can("accounts.branches") && branches.length > 1 ? (
            <SegmentedControl
              label="Accounts shown"
              value={scopeAll ? "all" : "branch"}
              options={[
                { value: "branch", label: "Current branch" },
                { value: "all", label: "All branches" },
              ]}
              onChange={(scope) => setScopeOverride(scope === "all")}
            />
          ) : null}
        </FilterBar>
        {!loaded ? (
          error ? null : (
            <SkeletonRows label="accounts" />
          )
        ) : displayedUsers.length === 0 ? (
          <NoMatches what="accounts" active={Boolean(searchQuery)} onClear={() => setSearchQuery("")} />
        ) : (
          <TableRegion label="Staff accounts table">
            <table className="data-table">
              <thead>
                <tr>
                  <th>User</th>
                  {showRole ? <th>Role</th> : null}
                  {showBranches ? <th>Branches</th> : null}
                  {showStatus ? <th>Status</th> : null}
                  {showActions ? <th className="text-right">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {displayedUsers.map((u) => (
                  <tr key={u.id} className="stack-row">
                    <td className={`cell-lead ${cellPad}`}>
                      {editMode.on ? (
                        <RecordFieldsForm
                          key={u.version}
                          name={`Edit ${u.displayName}`}
                          fields={[{ key: "displayName", label: "Name", value: u.displayName, required: true }]}
                          saveLabel="Save name"
                          onSave={async ({ displayName }) => {
                            try {
                              await renameUser(apiFetch, u, displayName);
                              await loadUsers();
                              return null;
                            } catch (err) {
                              return err instanceof ApiProblemError ? err.message : "Failed to save the name.";
                            }
                          }}
                        />
                      ) : (
                        <p className="font-medium">{u.displayName}</p>
                      )}
                      <p className="text-xs text-[var(--color-text-secondary)]">{u.email}</p>
                    </td>
                    {showRole ? (
                      <td className={`cell-figure ${cellPad} capitalize`}>
                        {editMode.on &&
                        can("roles.assign_manager") &&
                        u.id !== currentUser?.id &&
                        u.role !== "member" ? (
                          <select
                            aria-label={`Role of ${u.displayName}`}
                            value={u.role}
                            onChange={(e) => setStepUpAction({ kind: "role", user: u, role: e.target.value })}
                            className="field field-sm"
                          >
                            {u.role in ROLE_LABELS ? null : (
                              <option value={u.role}>{u.role === "trainer" ? "Trainer" : u.role}</option>
                            )}
                            {Object.entries(ROLE_LABELS)
                              .filter(([value]) => value === u.role || value !== "owner" || can("roles.assign_owner"))
                              .map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                          </select>
                        ) : (
                          u.role
                        )}
                      </td>
                    ) : null}
                    {showBranches ? (
                      <td className={`cell-detail ${cellPad}`}>
                        <div className="flex flex-wrap gap-1">
                          {(u.branchIds ?? (branchId ? [branchId] : [])).map((bid) => (
                            <span
                              key={bid}
                              className="inline-flex items-center rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--color-text-secondary)]"
                            >
                              {branchNameById.get(bid) ?? bid}
                            </span>
                          ))}
                        </div>
                      </td>
                    ) : null}
                    {showStatus ? (
                      <td className={`cell-state ${cellPad}`}>
                        <StatusBadge
                          tone={u.status === "active" ? "active" : "danger"}
                          label={formatStatus(u.status)}
                        />
                        <TemporaryPasswordNote deadline={u.temporaryPasswordExpiresAt} timeZone={timeZone} />
                      </td>
                    ) : null}
                    {showActions ? (
                      <td className={`cell-action ${cellPad}`}>
                        <div className="flex flex-wrap justify-end gap-2">
                          {editMode.on ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                loading={busyUserActionId === u.id}
                                onClick={() => setStepUpAction({ kind: "password", user: u })}
                              >
                                Reset password
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                loading={busyUserActionId === u.id}
                                onClick={() => setPendingAction({ kind: "toggle_status", user: u })}
                              >
                                {u.status === "active" ? "Disable" : "Enable"}
                              </Button>
                            </>
                          ) : null}
                          {can("accounts.security") ? (
                            <>
                              {editMode.on && branches.length > 1 && can("accounts.branches") ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => {
                                    setEditingBranchUser(u);
                                    setEditBranchIds(u.branchIds ?? (branchId ? [branchId] : []));
                                  }}
                                >
                                  Branches
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                allowOffline
                                loading={busyUserActionId === u.id}
                                onClick={() => void handleLoadSessions(u)}
                              >
                                Sessions
                              </Button>
                              {editMode.on && u.mfaEnabled && u.id !== currentUser?.id ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => setStepUpAction({ kind: "mfa", user: u })}
                                >
                                  Reset MFA
                                </Button>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
        {loaded ? (
          <ListFooter
            shown={users.length}
            hasMore={Boolean(nextCursor)}
            loading={loadingMore}
            onMore={() => void loadMoreUsers()}
            label="Load more users"
          />
        ) : null}{" "}
      </Card>

      <FormSheet
        open={adding}
        onOpenChange={setAdding}
        title="Add person"
        description="They get a temporary password and choose their own when they first sign in."
        error={error}
      >
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label htmlFor="acc-name" className="mb-1 block text-xs font-medium">
              Display name
              <RequiredMark />
            </label>
            <input
              id="acc-name"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="field w-full"
            />
          </div>
          <div>
            <label htmlFor="acc-email" className="mb-1 block text-xs font-medium">
              Email
              <RequiredMark />
            </label>
            <input
              id="acc-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="field w-full"
            />
          </div>
          <div>
            <label htmlFor="acc-role" className="mb-1 block text-xs font-medium">
              Role
            </label>
            <select id="acc-role" value={role} onChange={(e) => setRole(e.target.value)} className="field w-full">
              {can("roles.assign_owner") ? <option value="owner">Owner</option> : null}
              {can("roles.assign_manager") ? <option value="manager">Manager</option> : null}
              <option value="reception">Reception</option>
              <option value="trainer">Trainer</option>
              <option value="member">Member</option>
            </select>
          </div>
          {can("accounts.branches") && branches.length > 0 ? (
            <div>
              <p className="mb-1.5 text-xs font-medium">Branch access</p>
              <div className="space-y-1.5 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5">
                {branches.map((b) => {
                  const effectiveIds = createBranchIds.length > 0 ? createBranchIds : branchId ? [branchId] : [];
                  const checked = effectiveIds.includes(b.id);
                  const isLastSelected = checked && effectiveIds.length === 1;
                  return (
                    <label key={b.id} className="flex cursor-pointer items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isLastSelected}
                        onChange={(e) => {
                          const base = createBranchIds.length > 0 ? createBranchIds : branchId ? [branchId] : [];
                          if (e.target.checked) {
                            setCreateBranchIds(Array.from(new Set([...base, b.id])));
                          } else {
                            const next = base.filter((id) => id !== b.id);
                            if (next.length > 0) setCreateBranchIds(next);
                          }
                        }}
                      />
                      <span>{b.name}</span>
                      {isLastSelected ? (
                        <span className="text-[10px] text-[var(--color-text-secondary)]">(at least 1 required)</span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}
          <OwnerStepUpFields
            idPrefix="acc-create"
            passwordLabel="Your current password"
            password={createPassword}
            totp={createCode}
            onPasswordChange={setCreatePassword}
            onTotpChange={setCreateCode}
            disabled={submittingCreate}
          />
          <Button type="submit" className="w-full" loading={submittingCreate} disabled={!createPassword}>
            Add person
          </Button>
        </form>
      </FormSheet>

      {editingBranchUser ? (
        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Assign branches for {editingBranchUser.displayName}</CardTitle>
            <Button type="button" variant="ghost" onClick={() => setEditingBranchUser(null)}>
              Cancel
            </Button>
          </div>
          <form onSubmit={handleSaveUserBranches} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {branches.map((b) => {
                const checked = editBranchIds.includes(b.id);
                return (
                  <label
                    key={b.id}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                      checked
                        ? "border-[var(--color-accent)]/40 bg-[var(--color-accent)]/10 text-[var(--color-text-primary)]"
                        : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={checked && editBranchIds.length <= 1}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setEditBranchIds((prev) => Array.from(new Set([...prev, b.id])));
                        } else {
                          setEditBranchIds((prev) => (prev.length > 1 ? prev.filter((id) => id !== b.id) : prev));
                        }
                      }}
                    />
                    <span>{b.name}</span>
                  </label>
                );
              })}
            </div>
            <p className="text-[11px] text-[var(--color-text-secondary)]">
              At least one branch must remain assigned per account.
            </p>
            <OwnerStepUpFields
              idPrefix="acc-branches"
              passwordLabel="Your current password"
              password={branchPassword}
              totp={branchCode}
              onPasswordChange={setBranchPassword}
              onTotpChange={setBranchCode}
              disabled={savingBranches}
            />
            <div className="flex items-center gap-2">
              <Button type="submit" loading={savingBranches} disabled={!branchPassword}>
                Save branch access
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {stepUpAction ? (
        <StepUpPanel
          key={`${stepUpAction.kind}:${stepUpAction.user.id}:${stepUpAction.kind === "role" ? stepUpAction.role : ""}`}
          idPrefix="acc-step-up"
          title={
            stepUpAction.kind === "role"
              ? `Make ${stepUpAction.user.displayName} ${ROLE_LABELS[stepUpAction.role]}`
              : stepUpAction.kind === "mfa"
                ? `Reset two-factor authentication for ${stepUpAction.user.displayName}`
                : `Reset password for ${stepUpAction.user.displayName}`
          }
          description={
            stepUpAction.kind === "role"
              ? `Changes what ${stepUpAction.user.email} can see and do, and signs them out everywhere. Confirm with your own password and, if your account uses MFA, your authenticator or a recovery code.`
              : stepUpAction.kind === "mfa"
                ? `Use this when ${stepUpAction.user.email} has lost their authenticator and recovery codes. It removes both and signs out all of their sessions. Confirm with your own password and, if your account uses MFA, your authenticator or a recovery code.`
                : `Creates a new temporary password for ${stepUpAction.user.email}, signs out all of their sessions and asks them to choose a new password at the next sign-in. Confirm with your own password and, if your account uses MFA, your authenticator or a recovery code.`
          }
          confirmLabel={
            stepUpAction.kind === "role"
              ? "Change role"
              : stepUpAction.kind === "mfa"
                ? `Reset MFA and sign out ${stepUpAction.user.displayName}`
                : "Generate temporary password"
          }
          onConfirm={(stepUp) =>
            stepUpAction.kind === "role"
              ? handleChangeRole(stepUpAction.user, stepUpAction.role, stepUp)
              : stepUpAction.kind === "mfa"
                ? handleResetMfa(stepUpAction.user, stepUp)
                : handleResetPassword(stepUpAction.user, stepUp)
          }
          onCancel={() => setStepUpAction(null)}
        />
      ) : null}

      {selectedSessionsUser ? (
        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Active sessions for {selectedSessionsUser.displayName}</CardTitle>
            <Button type="button" variant="ghost" onClick={() => setSelectedSessionsUser(null)}>
              Close
            </Button>
          </div>
          {sessions.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">No active sessions.</p>
          ) : (
            <TableRegion label="User active sessions">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Prefix</th>
                    <th>Last seen</th>
                    <th>Client</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td>{s.id}</td>
                      <td>{formatDateTime(s.lastSeenAt, timeZone)}</td>
                      <td>{s.clientSummary ?? "Browser"}</td>
                      <td>
                        <Button
                          type="button"
                          variant="dangerOutline"
                          loading={busyUserActionId === s.sessionId}
                          onClick={() =>
                            setPendingAction({
                              kind: "revoke_session",
                              userId: selectedSessionsUser.id,
                              sessionId: s.sessionId,
                            })
                          }
                        >
                          Revoke
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          )}
        </Card>
      ) : null}

      <ConfirmDialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
        title={
          pendingAction?.kind === "toggle_status"
            ? `${pendingAction.user.status === "active" ? "Disable" : "Enable"} account`
            : "Revoke active session"
        }
        description={
          pendingAction?.kind === "toggle_status"
            ? pendingAction.user.status === "active"
              ? `Immediately signs out ${pendingAction.user.displayName} and blocks login access until re-enabled.`
              : `Restores login access for ${pendingAction.user.displayName}.`
            : "Immediately signs out this browser/device session."
        }
        consequence={
          pendingAction?.kind === "toggle_status"
            ? `Account: ${pendingAction.user.email} (${pendingAction.user.role})`
            : `Session prefix: ${pendingAction?.kind === "revoke_session" ? pendingAction.sessionId.slice(0, 8) : ""}`
        }
        confirmLabel={
          pendingAction?.kind === "toggle_status"
            ? pendingAction.user.status === "active"
              ? "Disable account"
              : "Enable account"
            : "Revoke session"
        }
        destructive={pendingAction?.kind !== "toggle_status" || pendingAction.user.status === "active"}
        onConfirm={async () => {
          if (!pendingAction) return;
          const act = pendingAction;
          setPendingAction(null);
          if (act.kind === "toggle_status") await handleToggleStatus(act.user);
          else await handleRevokeSession(act.userId, act.sessionId);
        }}
      />
    </div>
  );
}

export default function AccountsScreen() {
  return (
    <DemoData>
      <AccountsView />
    </DemoData>
  );
}
