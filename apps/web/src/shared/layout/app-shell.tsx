"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BranchClosedBanner } from "./branch-closed-banner";
import { CapacityBanner } from "./capacity-banner";
import { SessionMovedBanner } from "./session-moved-banner";
import { usePathname, useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Download, Ellipsis, LogOut, Menu, Monitor, Moon, Plus, Search, Settings, Sun, X } from "lucide-react";
import { isDemoMode } from "../config/mode";
import { useSession } from "../auth/session-context";
import { useDemoStore } from "@/demo/demo-store";
import { useServiceWorkerUpdate } from "../pwa/register-sw";
import { useTheme } from "../theme/theme-context";
import { useCustomization } from "../customization/preferences";
import { formatMoneyMinor } from "../lib/format";
import { cn } from "../lib/utils";
import { canAccessRoute } from "../auth/route-access";
import { headerAction } from "../navigation/nav-config";
import { mobileShortcuts, ownerOf } from "../navigation/nav-model";
import { attentionLines, demoDeskCounts } from "../api/attention";
import { useOwnerAlerts } from "./use-owner-alerts";
import { AccountMenu } from "./shell/account-menu";
import { AuthLayout } from "./shell/auth-layout";
import { CommandPalette } from "./shell/command-palette";
import { DesktopSidebar } from "./shell/desktop-sidebar";
import { NavLinks } from "./shell/nav-links";
import { NotificationMenu } from "./shell/notification-menu";
import { DemoBanner, OfflineBanner, RouteForbidden, UpdateBanner } from "./shell/shell-banners";
import { useInstallPrompt } from "./shell/use-install-prompt";
import { useShellOverview } from "./shell/use-shell-overview";
import { WorkspaceMenu } from "./shell/workspace-menu";

const PUBLIC_PATHS = new Set(["/", "/login", "/setup", "/offline", "/403", "/404"]);

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "FG";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
}

/**
 * The application frame: session redirects, banners, the desktop sidebar and header menus, the mobile header,
 * drawer and bottom bar, and the command palette. The pieces live in ./shell; this component owns the state they
 * share (which menu is open, the drawer, branch switching) and the role and alert values they read.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [branchSubmitting, setBranchSubmitting] = useState(false);

  const headerMenusRef = useRef<HTMLDivElement>(null);
  const phoneBellRef = useRef<HTMLDivElement>(null);

  const {
    loading,
    user,
    authenticated,
    mustChangePassword,
    online,
    capacity,
    sessionMoved,
    reloadAfterSessionMove,
    branchName: sessionBranchName,
    branchClosed,
    branches,
    switchBranch,
    logout,
  } = useSession();
  const demoStore = useDemoStore();
  const { hasUpdate, applyUpdate } = useServiceWorkerUpdate();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const { prefs } = useCustomization();
  const demo = isDemoMode();
  const ownerAlerts = useOwnerAlerts();
  const install = useInstallPrompt();
  const { branchName: serverBranchName, activeMembers: serverActiveMembers, desk: serverDesk } = useShellOverview(demo);

  const isPublicPath = PUBLIC_PATHS.has(pathname);

  useEffect(() => {
    if (demo || loading) return;
    if (!authenticated && !isPublicPath) {
      router.replace("/login");
      return;
    }
    if (authenticated && mustChangePassword && pathname !== "/my-account") {
      router.replace("/my-account");
    }
  }, [demo, loading, authenticated, mustChangePassword, isPublicPath, pathname, router]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((open) => !open);
      }
      if (e.key === "Escape") {
        setWorkspaceOpen(false);
        setNotifOpen(false);
        setAvatarOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const inside = (menu: HTMLElement | null) => menu?.contains(e.target as Node) ?? false;
      if (!inside(headerMenusRef.current) && !inside(phoneBellRef.current)) {
        setWorkspaceOpen(false);
        setNotifOpen(false);
        setAvatarOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, []);

  const handleSignOut = async () => {
    setAvatarOpen(false);
    await logout();
  };

  const role = demo ? demoStore.state.activeRole : (user?.role ?? null);
  const isStaff = role === "owner" || role === "manager" || role === "reception";
  const canViewMaintenance = role === "owner" || role === "manager" || role === "trainer";
  const homeHref = !demo && (role === "trainer" || role === "member") ? "/portal" : "/overview";
  const mainAction = headerAction(demo);
  // The tagline of Settings > Appearance; emptied there, the line goes away.
  const tagline = prefs.brandTagline.trim();
  // Screen-level role check (route-access.ts). The home screen always opens; the server still authorises every call.
  const routeForbidden =
    (demo || authenticated) && !isPublicPath && pathname !== homeHref && !canAccessRoute(pathname, role);

  const activeOwnerId = ownerOf(pathname)?.id ?? null;
  const mobileItems = mobileShortcuts({ role, demo });

  const blockProtectedRender =
    !demo && !isPublicPath && (loading || !authenticated || (mustChangePassword && pathname !== "/my-account"));

  const demoActiveMembers = demoStore.state.members.filter(
    (m) => demoStore.getDerivedMemberStatus(m.id) === "active",
  ).length;

  const workspaceName = demo ? demoStore.state.branch.name : (sessionBranchName ?? serverBranchName ?? "Forge");
  const activeMembersCount = demo ? demoActiveMembers : serverActiveMembers;
  // The Gym desk builds its "Needs attention" list from the same function, so the bell and the page agree.
  const desk = demo
    ? demoDeskCounts(demoStore.state, demoStore.getInvoiceOutstandingMinor)
    : serverDesk && { ...serverDesk, overdueMaintenance: canViewMaintenance ? serverDesk.overdueMaintenance : 0 };
  const attention = attentionLines({
    ownerLines: ownerAlerts.alerts ? ownerAlerts.lines : null,
    showsDues: !ownerAlerts.enabled || prefs.alerts.dues,
    desk: isStaff ? desk : null,
    formatMoney: formatMoneyMinor,
  });
  const accountName = demo
    ? demoStore.state.activeRole.charAt(0).toUpperCase() + demoStore.state.activeRole.slice(1)
    : (user?.displayName ?? "Guest");
  const accountSub = demo ? `Demo · ${demoStore.state.activeRole}` : (user?.role ?? "Signed out");
  const accountInitials = getInitials(accountName);

  const ThemeIcon = themeMode === "light" ? Sun : themeMode === "dark" ? Moon : Monitor;
  const isAuthLayout =
    pathname === "/login" ||
    pathname === "/setup" ||
    (!demo && !authenticated && (pathname === "/offline" || pathname === "/403" || pathname === "/404"));

  if (isAuthLayout) {
    return (
      <AuthLayout
        authenticated={authenticated}
        homeHref={homeHref}
        demo={demo}
        online={online}
        workspaceName={workspaceName}
      >
        {children}
      </AuthLayout>
    );
  }

  return (
    <div className="flex min-h-screen flex-col text-[var(--color-text-primary)]">
      {!online ? <OfflineBanner /> : null}

      {sessionMoved ? <SessionMovedBanner onReload={reloadAfterSessionMove} /> : null}
      {capacity ? <CapacityBanner notice={capacity} /> : null}
      {!demo && authenticated && branchClosed ? <BranchClosedBanner canManage={role === "owner"} /> : null}

      {hasUpdate ? <UpdateBanner onApply={applyUpdate} /> : null}

      <div className="flex min-h-0 w-full min-w-0 flex-1 lg:gap-5 lg:px-5">
        <DesktopSidebar
          homeHref={homeHref}
          tagline={tagline}
          pathname={pathname}
          role={role}
          demo={demo}
          online={online}
        />

        {/* Main Content Column */}
        <div className="flex min-w-0 flex-1 flex-col pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-0">
          {/* Desktop top bar: floats, with the page fading out behind the gap above it */}
          <header
            ref={headerMenusRef}
            className="sticky top-0 z-20 hidden pt-4 before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:-z-10 before:h-8 before:backdrop-blur-lg before:[mask-image:linear-gradient(black_50%,transparent)] lg:block"
          >
            <div className="glass-navigation flex min-h-15 flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-border)] px-3 py-2">
              <WorkspaceMenu
                open={workspaceOpen}
                onToggle={() => {
                  setWorkspaceOpen((o) => !o);
                  setNotifOpen(false);
                  setAvatarOpen(false);
                }}
                onClose={() => setWorkspaceOpen(false)}
                workspaceName={workspaceName}
                activeMembersCount={activeMembersCount}
                online={online}
                demo={demo}
                role={role}
                branchSubmitting={branchSubmitting}
                setBranchSubmitting={setBranchSubmitting}
              />

              {/* CENTER: Universal Command Search */}
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Universal search command palette"
                className="flex h-9 min-w-0 flex-1 max-w-sm items-center justify-between gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">Search members, classes, invoices...</span>
                </span>
                <kbd className="shrink-0 rounded-md bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-sans text-xs text-[var(--color-text-secondary)]">
                  ⌘K
                </kbd>
              </button>

              {/* RIGHT: main action, then notifications, Settings (its only entry) and the account */}
              <div className="flex shrink-0 items-center gap-2.5">
                {install.canInstall ? (
                  <button
                    type="button"
                    onClick={() => void install.install()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)] px-3 text-sm font-semibold text-[var(--color-accent-text)] hover:bg-[var(--color-bg-hover)]"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Install app</span>
                  </button>
                ) : null}

                {isStaff ? (
                  <Link
                    href={mainAction.href}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--color-accent)] px-3.5 text-sm font-semibold text-[var(--color-accent-ink)] transition-colors hover:bg-[var(--color-accent-hover)]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{mainAction.label}</span>
                  </Link>
                ) : null}

                <NotificationMenu
                  open={notifOpen}
                  onToggle={() => {
                    if (!notifOpen) ownerAlerts.refresh();
                    setNotifOpen((o) => !o);
                    setWorkspaceOpen(false);
                    setAvatarOpen(false);
                  }}
                  onClose={() => setNotifOpen(false)}
                  lines={attention}
                  online={online}
                  ownerAlerts={ownerAlerts}
                  isStaff={isStaff}
                />

                <Link
                  href="/settings"
                  aria-label="Settings"
                  title="Settings"
                  className={cn(
                    "inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors",
                    activeOwnerId === "settings"
                      ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                      : "text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]",
                  )}
                >
                  <Settings className="h-4 w-4" aria-hidden="true" />
                </Link>

                <AccountMenu
                  open={avatarOpen}
                  onToggle={() => {
                    setAvatarOpen((o) => !o);
                    setWorkspaceOpen(false);
                    setNotifOpen(false);
                  }}
                  initials={accountInitials}
                  name={accountName}
                  sub={accountSub}
                  demo={demo}
                  onSignOut={handleSignOut}
                />
              </div>
            </div>
          </header>

          {demo ? <DemoBanner /> : null}

          {/* Mobile Sticky Top Header */}
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[var(--color-border)] glass-navigation px-4 lg:hidden">
            <div className="flex min-w-0 items-center gap-2">
              <Link
                href={homeHref}
                className="font-display text-lg font-extrabold tracking-tight text-[var(--color-text-primary)]"
              >
                forge<span className="text-[var(--color-accent-text)]">.</span>
              </Link>
              <span className="truncate rounded-full border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-1 text-xs font-medium">
                {workspaceName}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Search command palette"
                onClick={() => setSearchOpen(true)}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
              </button>
              <div ref={phoneBellRef}>
                <NotificationMenu
                  large
                  open={notifOpen}
                  onToggle={() => {
                    if (!notifOpen) ownerAlerts.refresh();
                    setNotifOpen((o) => !o);
                  }}
                  onClose={() => setNotifOpen(false)}
                  lines={attention}
                  online={online}
                  ownerAlerts={ownerAlerts}
                  isStaff={isStaff}
                />
              </div>
              <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
                <Dialog.Trigger asChild>
                  <button
                    type="button"
                    aria-label="Open navigation menu"
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
                  >
                    <Menu className="h-5 w-5" aria-hidden="true" />
                  </button>
                </Dialog.Trigger>
                <Dialog.Portal>
                  <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-scrim)]/60" />
                  <Dialog.Content
                    aria-label="Navigation menu"
                    className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-[var(--color-border)] glass-navigation p-4"
                  >
                    <Dialog.Description className="sr-only">
                      Primary navigation links and branch switcher.
                    </Dialog.Description>
                    <div className="mb-3 flex items-start justify-between">
                      <div>
                        <Dialog.Title className="font-display text-lg font-extrabold tracking-tight">
                          forge<span className="text-[var(--color-accent-text)]">.</span>
                        </Dialog.Title>
                        {tagline ? (
                          <p className="mt-0.5 text-[11px] font-medium tracking-wide text-[var(--color-text-secondary)] uppercase">
                            {tagline}
                          </p>
                        ) : null}
                      </div>
                      <Dialog.Close asChild>
                        <button
                          type="button"
                          aria-label="Close navigation menu"
                          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-[var(--color-bg-subtle)]"
                        >
                          <X className="h-5 w-5" aria-hidden="true" />
                        </button>
                      </Dialog.Close>
                    </div>
                    {!demo && branches.length > 1 ? (
                      <div className="mb-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2">
                        <label
                          htmlFor="mobile-branch-select"
                          className="mb-1 block text-[10px] font-semibold tracking-wider text-[var(--color-text-secondary)] uppercase"
                        >
                          Active branch
                        </label>
                        <select
                          id="mobile-branch-select"
                          disabled={branchSubmitting}
                          value={branches.find((b) => b.isCurrent)?.id ?? ""}
                          onChange={async (e) => {
                            const id = e.target.value;
                            if (!id) return;
                            setBranchSubmitting(true);
                            try {
                              await switchBranch(id);
                              setDrawerOpen(false);
                            } finally {
                              setBranchSubmitting(false);
                            }
                          }}
                          className="field field-sm w-full font-medium"
                        >
                          {branches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.closedAt ? `${b.name} (closed)` : b.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                    <div className="flex-1 overflow-y-auto">
                      <NavLinks pathname={pathname} role={role} demo={demo} onNavigate={() => setDrawerOpen(false)} />
                    </div>
                    <div className="border-t border-[var(--color-border)] pt-3">
                      {isStaff ? (
                        <div className="mb-2 flex gap-2">
                          <Link
                            href={mainAction.href}
                            onClick={() => setDrawerOpen(false)}
                            className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--color-accent)] px-2 text-sm font-semibold text-[var(--color-accent-ink)]"
                          >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                            <span>{mainAction.label}</span>
                          </Link>
                          {demo ? null : (
                            <Link
                              href="/members/new"
                              onClick={() => setDrawerOpen(false)}
                              className="flex min-h-11 flex-1 items-center justify-center rounded-xl border border-[var(--color-border-strong)] px-2 text-sm font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                            >
                              Enroll and pay
                            </Link>
                          )}
                        </div>
                      ) : null}
                      <Link
                        href="/settings"
                        onClick={() => setDrawerOpen(false)}
                        className="mb-1 flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                      >
                        <Settings className="h-4 w-4" aria-hidden="true" />
                        <span>Settings</span>
                      </Link>
                      <button
                        type="button"
                        aria-label={`Theme: ${themeMode} (switch)`}
                        onClick={() =>
                          setThemeMode(themeMode === "dark" ? "light" : themeMode === "light" ? "system" : "dark")
                        }
                        className="mb-1 flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                      >
                        <ThemeIcon className="h-4 w-4" aria-hidden="true" />
                        <span className="capitalize">{themeMode} theme</span>
                      </button>
                      {!demo && authenticated ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setDrawerOpen(false);
                              void handleSignOut();
                            }}
                            className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-sm font-medium text-[var(--color-danger-text)] hover:bg-[var(--color-bg-subtle)]"
                          >
                            <LogOut className="h-4 w-4" aria-hidden="true" />
                            <span>Logout</span>
                          </button>
                        </>
                      ) : null}
                    </div>
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
            </div>
          </header>

          <main className="@container w-full min-w-0 flex-1 p-4 sm:p-6 lg:px-0 lg:pt-5">
            {blockProtectedRender ? (
              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-6 text-sm text-[var(--color-text-secondary)]">
                {loading ? "Checking session..." : "Redirecting to sign in..."}
              </div>
            ) : routeForbidden ? (
              <RouteForbidden role={role} homeHref={homeHref} />
            ) : (
              children
            )}
          </main>
        </div>
      </div>

      <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} role={role} demo={demo} isStaff={isStaff} />

      {/* Mobile bottom bar: floats above the home indicator */}
      <nav
        aria-label="Mobile shortcuts"
        style={{ gridTemplateColumns: `repeat(${mobileItems.length + 1}, minmax(0, 1fr))` }}
        className="glass-popover fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 mx-auto grid max-w-md gap-1 rounded-full border p-1.5 lg:hidden"
      >
        {mobileItems.map((item) => {
          const Icon = item.icon;
          const active = activeOwnerId === item.id;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-medium",
                active
                  ? "bg-[var(--color-bg-subtle)] font-semibold text-[var(--color-text-primary)]"
                  : "text-[var(--color-text-secondary)]",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span>{item.shortLabel ?? item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen(true)}
          className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-medium text-[var(--color-text-secondary)]"
        >
          <Ellipsis className="h-5 w-5" aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
