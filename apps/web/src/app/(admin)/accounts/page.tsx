"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";

interface UserRow {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  mfaEnabled?: boolean;
  version: number;
  branchIds?: string[];
}

interface SessionRow {
  id: string;
  sessionId: string;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  clientSummary: string | null;
}

export default function AccountsPage() {
  const demo = isDemoMode();
  const { user: currentUser, branchId, branches, apiFetch, authenticated } = useSession();
  const { prefs } = useCustomization();
  const accView = prefs.views.accounts;
  const [users, setUsers] = useState<UserRow[]>([]);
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
  const [revealedPassword, setRevealedPassword] = useState<{ label: string; password: string } | null>(null);
  const [selectedSessionsUser, setSelectedSessionsUser] = useState<UserRow | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [submittingCreate, setSubmittingCreate] = useState(false);
  const [savingBranches, setSavingBranches] = useState(false);
  const [busyUserActionId, setBusyUserActionId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    | { kind: "reset_password"; user: UserRow }
    | { kind: "toggle_status"; user: UserRow }
    | { kind: "revoke_session"; userId: string; sessionId: string }
    | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [mfaResetUser, setMfaResetUser] = useState<UserRow | null>(null);
  const [stepUpPassword, setStepUpPassword] = useState("");
  const [stepUpCode, setStepUpCode] = useState("");
  const [resettingMfa, setResettingMfa] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const closeMfaReset = () => {
    setMfaResetUser(null);
    setStepUpPassword("");
    setStepUpCode("");
  };

  const branchNameById = React.useMemo(
    () => new Map(branches.map((b) => [b.id, b.name])),
    [branches],
  );

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadUsers = useCallback(async (allBranches = scopeAll) => {
    if (demo || !authenticated) return;
    try {
      const qs = new URLSearchParams({ limit: String(accView.pageSize) });
      if (allBranches && currentUser?.role === "owner") qs.set("scope", "all");
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: UserRow[]; nextCursor?: string | null }>(`/api/v1/users?${qs.toString()}`);
      setUsers(data.items);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load accounts.");
    }
  }, [accView.pageSize, apiFetch, authenticated, currentUser, debouncedSearch, demo, scopeAll]);

  const loadMoreUsers = async () => {
    if (!nextCursor || loadingMore || demo || !authenticated) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({ limit: String(accView.pageSize), cursor: nextCursor });
      if (scopeAll && currentUser?.role === "owner") qs.set("scope", "all");
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: UserRow[]; nextCursor?: string | null }>(`/api/v1/users?${qs.toString()}`);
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
    if (!demo && authenticated) {
      const qs = new URLSearchParams({ limit: String(accView.pageSize) });
      if (scopeAll && currentUser?.role === "owner") qs.set("scope", "all");
      if (debouncedSearch) qs.set("q", debouncedSearch);
      void apiFetch<{ items: UserRow[]; nextCursor?: string | null }>(`/api/v1/users?${qs.toString()}`)
        .then(({ data }) => {
          if (!active) return;
          setUsers(data.items);
          setNextCursor(data.nextCursor ?? null);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [accView.pageSize, apiFetch, authenticated, currentUser?.role, debouncedSearch, demo, scopeAll]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingCreate) return;
    setError(null);
    setRevealedPassword(null);
    setSubmittingCreate(true);
    try {
      const assignedIds = createBranchIds.length > 0 ? createBranchIds : (branchId ? [branchId] : undefined);
      const { data } = await apiFetch<{ user: UserRow; temporaryPassword: string }>("/api/v1/users", {
        method: "POST",
        body: {
          email: email.trim(),
          displayName: displayName.trim(),
          role,
          memberId: null,
          trainerId: null,
          branchIds: assignedIds,
        },
      });
      setRevealedPassword({ label: `${email.trim()} (${role})`, password: data.temporaryPassword });
      setEmail("");
      setDisplayName("");
      setCreateBranchIds([]);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create account.");
    } finally {
      setSubmittingCreate(false);
    }
  };

  const handleSaveUserBranches = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranchUser || editBranchIds.length === 0 || savingBranches) return;
    setError(null);
    setSavingBranches(true);
    try {
      await apiFetch(`/api/v1/users/${editingBranchUser.id}/branches`, {
        method: "PUT",
        ifMatch: editingBranchUser.version,
        body: { branchIds: editBranchIds },
      });
      setEditingBranchUser(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update branch access.");
    } finally {
      setSavingBranches(false);
    }
  };

  const handleToggleStatus = async (u: UserRow) => {
    setError(null);
    setBusyUserActionId(u.id);
    const endpoint = u.status === "active" ? `/api/v1/users/${u.id}/disable` : `/api/v1/users/${u.id}/enable`;
    try {
      await apiFetch(endpoint, { method: "POST" });
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update account status.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  const handleResetPassword = async (u: UserRow) => {
    setError(null);
    setBusyUserActionId(u.id);
    try {
      const { data } = await apiFetch<{ temporaryPassword: string }>(`/api/v1/users/${u.id}/reset-password`, {
        method: "POST",
      });
      setRevealedPassword({ label: `Password reset for ${u.displayName}`, password: data.temporaryPassword });
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to reset password.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  const handleResetMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaResetUser) return;
    setError(null);
    setNotice(null);
    setResettingMfa(true);
    const code = stepUpCode.trim();
    try {
      await apiFetch(`/api/v1/users/${encodeURIComponent(mfaResetUser.id)}/mfa-reset`, {
        method: "POST",
        body: JSON.stringify({
          currentPassword: stepUpPassword,
          ...(code ? (/^\d{6}$/.test(code) ? { totpCode: code } : { recoveryCode: code }) : {}),
        }),
      });
      setNotice(`Two-factor authentication was reset for ${mfaResetUser.displayName}. Their sessions were signed out; they can enroll again from Settings.`);
      closeMfaReset();
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to reset two-factor authentication.");
    } finally {
      setStepUpPassword("");
      setResettingMfa(false);
    }
  };

  const handleLoadSessions = async (u: UserRow) => {
    setError(null);
    setBusyUserActionId(u.id);
    try {
      const { data } = await apiFetch<{ items: SessionRow[] }>(`/api/v1/users/${u.id}/sessions`);
      setSelectedSessionsUser(u);
      setSessions(data.items);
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
      await apiFetch(`/api/v1/users/${userId}/sessions/${sessionId}/revoke`, { method: "POST" });
      if (selectedSessionsUser) await handleLoadSessions(selectedSessionsUser);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to revoke session.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Accounts & Roles" subtitle="Provision staff accounts, manage roles, and revoke active sessions" />
        <Card>
          <CardTitle>Staff Accounts</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            User credential and session management is available in server mode. Use the demo banner role switcher to test roles.
          </p>
        </Card>
      </div>
    );
  }

  const showRole = !accView.hiddenColumns.includes("role");
  const showBranches = !accView.hiddenColumns.includes("branches");
  const showStatus = !accView.hiddenColumns.includes("status");
  const showActions = !accView.hiddenColumns.includes("actions");
  const cellPad = accView.density === "compact" ? "py-1.5" : "py-2.5";
  const displayedUsers = users;
  const colSpanCount =
    1 + (showRole ? 1 : 0) + (showBranches ? 1 : 0) + (showStatus ? 1 : 0) + (showActions ? 1 : 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounts & Roles"
        subtitle="Provision staff accounts, manage roles, and revoke active sessions"
        actions={
          <ViewCustomizer
            sectionKey="accounts"
            title="Staff Accounts"
            columns={[
              { id: "role", label: "Role" },
              { id: "branches", label: "Branches" },
              { id: "status", label: "Status" },
              { id: "actions", label: "Actions" },
            ]}
            filterOptions={
              currentUser?.role === "owner" && branches.length > 1
                ? [
                    { value: "branch", label: "Current branch" },
                    { value: "all", label: "All branches" },
                  ]
                : undefined
            }
            onApplyFilter={(val) => setScopeOverride(val === "all")}
          />
        }
      />

      {revealedPassword ? (
        <div role="status" className="rounded-lg border border-[var(--color-info)]/40 bg-[var(--color-info-bg)] p-4 text-sm text-[var(--color-info-text)]">
          <p className="font-semibold">One-time temporary password ({revealedPassword.label})</p>
          <p className="mt-1 font-mono text-base font-bold text-[var(--color-text-primary)]">{revealedPassword.password}</p>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
            Share securely once. The user must change it immediately upon sign-in.
          </p>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle className="mb-3">Create account</CardTitle>
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label htmlFor="acc-name" className="mb-1 block text-xs font-medium">
                Display name (required)
              </label>
              <input
                id="acc-name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="acc-email" className="mb-1 block text-xs font-medium">
                Email (required)
              </label>
              <input
                id="acc-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="acc-role" className="mb-1 block text-xs font-medium">
                Role
              </label>
              <select
                id="acc-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] px-3 py-2 text-sm"
              >
                {currentUser?.role === "owner" ? <option value="owner">Owner</option> : null}
                {currentUser?.role === "owner" ? <option value="manager">Manager</option> : null}
                <option value="reception">Reception</option>
                <option value="trainer">Trainer</option>
                <option value="member">Member</option>
              </select>
            </div>
            {currentUser?.role === "owner" && branches.length > 0 ? (
              <div>
                <p className="mb-1.5 text-xs font-medium">Branch access</p>
                <div className="space-y-1.5 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5">
                  {branches.map((b) => {
                    const effectiveIds = createBranchIds.length > 0 ? createBranchIds : (branchId ? [branchId] : []);
                    const checked = effectiveIds.includes(b.id);
                    const isLastSelected = checked && effectiveIds.length === 1;
                    return (
                      <label key={b.id} className="flex cursor-pointer items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isLastSelected}
                          onChange={(e) => {
                            const base = createBranchIds.length > 0 ? createBranchIds : (branchId ? [branchId] : []);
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
            <Button type="submit" loading={submittingCreate} className="w-full">
              Create user
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{scopeAll ? "All organization users" : "Branch users"}</CardTitle>
              <p className="text-xs text-[var(--color-text-secondary)]">Showing {users.length} account(s)</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="Search accounts by name or email"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or email…"
                className="min-h-10 w-48 rounded-lg border border-[var(--color-border)] px-3 text-xs"
              />
              {currentUser?.role === "owner" && branches.length > 1 ? (
                <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setScopeOverride(false)}
                    className={`rounded-md px-2.5 py-1 font-medium ${!scopeAll ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "text-[var(--color-text-secondary)]"}`}
                  >
                    Current branch
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeOverride(true)}
                    className={`rounded-md px-2.5 py-1 font-medium ${scopeAll ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "text-[var(--color-text-secondary)]"}`}
                  >
                    All branches
                  </button>
                </div>
              ) : null}
            </div>
          </div>
          <div tabIndex={0} role="region" aria-label="Staff accounts table" className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                  <th className="py-2 pr-3">User</th>
                  {showRole ? <th className="py-2 pr-3">Role</th> : null}
                  {showBranches ? <th className="py-2 pr-3">Branches</th> : null}
                  {showStatus ? <th className="py-2 pr-3">Status</th> : null}
                  {showActions ? <th className="py-2">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {displayedUsers.length === 0 ? (
                  <tr>
                    <td colSpan={colSpanCount} className="py-6 text-center text-xs text-[var(--color-text-secondary)]">
                      No staff or member accounts found.
                    </td>
                  </tr>
                ) : (
                  displayedUsers.map((u) => (
                    <tr key={u.id} className="border-b border-[var(--color-border)]">
                      <td className={`${cellPad} pr-3`}>
                        <p className="font-medium">{u.displayName}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">{u.email}</p>
                      </td>
                      {showRole ? <td className={`${cellPad} pr-3 capitalize`}>{u.role}</td> : null}
                      {showBranches ? (
                        <td className={`${cellPad} pr-3`}>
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
                        <td className={`${cellPad} pr-3`}>
                          <StatusBadge tone={u.status === "active" ? "active" : "danger"} label={u.status} />
                        </td>
                      ) : null}
                      {showActions ? (
                        <td className={cellPad}>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              loading={busyUserActionId === u.id}
                              onClick={() => setPendingAction({ kind: "reset_password", user: u })}
                            >
                              Reset password
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              loading={busyUserActionId === u.id}
                              onClick={() => setPendingAction({ kind: "toggle_status", user: u })}
                            >
                              {u.status === "active" ? "Disable" : "Enable"}
                            </Button>
                            {currentUser?.role === "owner" ? (
                              <>
                                {branches.length > 1 ? (
                                  <Button
                                    type="button"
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
                                  variant="secondary"
                                  allowOffline
                                  loading={busyUserActionId === u.id}
                                  onClick={() => void handleLoadSessions(u)}
                                >
                                  Sessions
                                </Button>
                                {u.mfaEnabled && u.id !== currentUser?.id ? (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => {
                                      setNotice(null);
                                      setMfaResetUser(u);
                                    }}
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
                  ))
                )}
              </tbody>
            </table>
          </div>
          {nextCursor ? (
            <div className="mt-3 flex justify-center border-t border-[var(--color-border)] pt-3">
              <Button type="button" variant="secondary" size="sm" loading={loadingMore} onClick={() => void loadMoreUsers()}>
                Load more users
              </Button>
            </div>
          ) : null}
        </Card>
      </div>

      {editingBranchUser ? (
        <Card className="space-y-3">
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
            <div className="flex items-center gap-2">
              <Button type="submit" loading={savingBranches}>Save branch access</Button>
            </div>
          </form>
        </Card>
      ) : null}

      {mfaResetUser ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Reset two-factor authentication for {mfaResetUser.displayName}</CardTitle>
            <Button type="button" variant="ghost" onClick={closeMfaReset}>
              Cancel
            </Button>
          </div>
          <p className="text-xs text-[var(--color-text-secondary)]">
            Use this when {mfaResetUser.email} has lost their authenticator and recovery codes. It removes their
            authenticator and recovery codes and signs out all of their sessions. Confirm with your own password and,
            if your account uses MFA, your authenticator or a recovery code.
          </p>
          <form onSubmit={handleResetMfa} className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="password"
                aria-label="Your current password"
                required
                autoComplete="current-password"
                placeholder="Your current password"
                value={stepUpPassword}
                onChange={(e) => setStepUpPassword(e.target.value)}
                className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-sm text-[var(--color-text-primary)]"
              />
              <input
                aria-label="Your authenticator or recovery code"
                autoComplete="one-time-code"
                maxLength={24}
                placeholder="Authenticator code or recovery code (if your MFA is on)"
                value={stepUpCode}
                onChange={(e) => setStepUpCode(e.target.value)}
                className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 font-mono text-sm text-[var(--color-text-primary)]"
              />
            </div>
            <Button type="submit" variant="danger" loading={resettingMfa} disabled={!stepUpPassword}>
              Reset MFA and sign out {mfaResetUser.displayName}
            </Button>
          </form>
        </Card>
      ) : null}

      {selectedSessionsUser ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Active sessions for {selectedSessionsUser.displayName}</CardTitle>
            <Button type="button" variant="ghost" onClick={() => setSelectedSessionsUser(null)}>
              Close
            </Button>
          </div>
          {sessions.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">No active sessions.</p>
          ) : (
            <div tabIndex={0} role="region" aria-label="User active sessions" className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-secondary)]">
                    <th className="py-2 pr-3">Prefix</th>
                    <th className="py-2 pr-3">Last seen</th>
                    <th className="py-2 pr-3">Client</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} className="border-b border-[var(--color-border)]">
                      <td className="py-2 pr-3 font-mono text-xs">{s.id}</td>
                      <td className="py-2 pr-3 text-xs">{s.lastSeenAt.slice(0, 19).replace("T", " ")}</td>
                      <td className="py-2 pr-3 text-xs">{s.clientSummary ?? "Browser"}</td>
                      <td className="py-2">
                        <Button
                          type="button"
                          variant="danger"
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
            </div>
          )}
        </Card>
      ) : null}

      <ConfirmDialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
        title={
          pendingAction?.kind === "reset_password"
            ? "Reset account password"
            : pendingAction?.kind === "toggle_status"
              ? `${pendingAction.user.status === "active" ? "Disable" : "Enable"} account`
              : "Revoke active session"
        }
        description={
          pendingAction?.kind === "reset_password"
            ? `Generates a new temporary password for ${pendingAction.user.displayName} and forces password rotation on next login.`
            : pendingAction?.kind === "toggle_status"
              ? pendingAction.user.status === "active"
                ? `Immediately signs out ${pendingAction.user.displayName} and blocks login access until re-enabled.`
                : `Restores login access for ${pendingAction.user.displayName}.`
              : "Immediately signs out this browser/device session."
        }
        consequence={
          pendingAction?.kind === "reset_password"
            ? `Account: ${pendingAction.user.email} · Existing active sessions will be revoked.`
            : pendingAction?.kind === "toggle_status"
              ? `Account: ${pendingAction.user.email} (${pendingAction.user.role})`
              : `Session prefix: ${pendingAction?.kind === "revoke_session" ? pendingAction.sessionId.slice(0, 8) : ""}`
        }
        confirmLabel={
          pendingAction?.kind === "reset_password"
            ? "Generate temporary password"
            : pendingAction?.kind === "toggle_status"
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
          if (act.kind === "reset_password") await handleResetPassword(act.user);
          else if (act.kind === "toggle_status") await handleToggleStatus(act.user);
          else await handleRevokeSession(act.userId, act.sessionId);
        }}
      />
    </div>
  );
}
