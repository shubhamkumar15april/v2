"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CapacityBanner } from "./capacity-banner";
import { usePathname, useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Bell,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  LogOut,
  Menu,
  Minus,
  Monitor,
  Moon,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Sun,
  WifiOff,
  X,
} from "lucide-react";
import { isDemoMode } from "../config/mode";
import { useSession } from "../auth/session-context";
import { useDemoStore } from "@/demo/demo-store";
import { useServiceWorkerUpdate } from "../pwa/register-sw";
import { useTheme, type ForgeThemeMode } from "../theme/theme-context";
import { useCustomization } from "../customization/preferences";
import { cn } from "../lib/utils";
import { canAccessRoute } from "../auth/route-access";
import { FIXED_NAV_GROUPS, SETTINGS_MENU, type PrimaryItem } from "../navigation/nav-config";
import {
  commandEntries,
  mobileShortcuts,
  ownerOf,
  visiblePrimaryGroups,
  visibleSections,
} from "../navigation/nav-model";
import { CollapseToggle } from "../navigation/collapse-toggle";
import { useOwnerAlerts } from "./use-owner-alerts";
import type { Role } from "@/demo/types";

const PUBLIC_PATHS = new Set(["/", "/login", "/setup", "/offline", "/403", "/404"]);

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "FG";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
}

function NavItemLink({
  item,
  active,
  collapsed,
  onNavigate,
}: {
  item: PrimaryItem;
  active: boolean;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      title={collapsed ? item.label : undefined}
      className={cn(
        "relative flex min-h-11 items-center rounded-lg border-l-2 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)] lg:min-h-9",
        collapsed ? "justify-center px-0" : "gap-2.5 px-2.5",
        active
          ? "border-[var(--color-accent)] bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)]"
          : "border-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]/60 hover:text-[var(--color-text-primary)]",
      )}
    >
      <Icon
        className={cn(
          "h-4 w-4 shrink-0",
          active ? "text-[var(--color-accent-text)]" : "text-[var(--color-text-secondary)]",
        )}
      />
      {!collapsed ? <span className="truncate">{item.label}</span> : null}
    </Link>
  );
}

/** The primary sidebar, built from nav-config.ts. The item that owns the current route is the one active entry. */
function NavLinks({
  pathname,
  role,
  demo,
  collapsed = false,
  onNavigate,
  id,
}: {
  pathname: string;
  role: string | null;
  demo: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
  id?: string;
}) {
  const { prefs, updatePrefs } = useCustomization();
  const collapsedGroups = prefs.nav.collapsedGroups;
  const activeId = ownerOf(pathname)?.id ?? null;
  const groupIdBase = React.useId();

  const toggleGroup = (groupName: string) => {
    updatePrefs((prev) => ({
      ...prev,
      nav: {
        ...prev.nav,
        collapsedGroups: {
          ...prev.nav.collapsedGroups,
          [groupName]: !prev.nav.collapsedGroups[groupName],
        },
      },
    }));
  };

  const groups = visiblePrimaryGroups({ role, demo });
  const allAllowedItems = groups.flatMap((g) => g.items);
  const pinnedItems = prefs.nav.pinnedHrefs
    .map((href) => allAllowedItems.find((i) => i.href === href))
    .filter((i): i is PrimaryItem => Boolean(i))
    .filter((i) => !prefs.nav.hiddenHrefs.includes(i.href));
  const pinnedHrefSet = new Set(pinnedItems.map((i) => i.href));

  return (
    <nav id={id} aria-label="Primary navigation" className="space-y-3">
      {pinnedItems.length > 0 ? (
        <div>
          {!collapsed ? (
            <p className="mb-1 px-2.5 py-1 text-xs font-semibold tracking-wider text-[var(--color-accent-text)] uppercase">
              Pinned
            </p>
          ) : null}
          <ul className="space-y-0.5">
            {pinnedItems.map((item) => (
              <li key={`pin-${item.href}`}>
                <NavItemLink item={item} active={item.id === activeId} collapsed={collapsed} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {groups.map((section, sectionIdx) => {
        const visibleItems = section.items.filter(
          (i) => !pinnedHrefSet.has(i.href) && (!prefs.nav.hiddenHrefs.includes(i.href) || i.id === activeId),
        );

        if (visibleItems.length === 0) return null;

        const collapsible = section.label !== null && !FIXED_NAV_GROUPS.has(section.group);
        const hasActiveChild = visibleItems.some((item) => item.id === activeId);
        const isCollapsed = !collapsed && Boolean(collapsible && collapsedGroups[section.group] && !hasActiveChild);
        const listId = `${groupIdBase}-${sectionIdx}`;

        return (
          <div key={section.group}>
            {collapsed ? (
              sectionIdx > 0 || pinnedItems.length > 0 ? (
                <div className="mx-2 my-1.5 border-t border-[var(--color-border)]/70" aria-hidden="true" />
              ) : null
            ) : collapsible ? (
              <button
                type="button"
                onClick={() => toggleGroup(section.group)}
                aria-expanded={!isCollapsed}
                aria-controls={listId}
                className="mb-1 flex w-full items-center justify-between rounded-md px-2.5 py-1 text-xs font-semibold tracking-wider text-[var(--color-text-secondary)] uppercase hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)]"
              >
                <span>{section.label}</span>
                {isCollapsed ? (
                  <Plus className="h-3 w-3 opacity-70" aria-hidden="true" />
                ) : (
                  <Minus className="h-3 w-3 opacity-70" aria-hidden="true" />
                )}
              </button>
            ) : section.label !== null ? (
              <p className="mb-1 px-2.5 py-1 text-xs font-semibold tracking-wider text-[var(--color-text-secondary)] uppercase">
                {section.label}
              </p>
            ) : null}

            {!isCollapsed ? (
              <ul id={listId} className="space-y-0.5">
                {visibleItems.map((item) => (
                  <li key={item.href}>
                    <NavItemLink
                      item={item}
                      active={item.id === activeId}
                      collapsed={collapsed}
                      onNavigate={onNavigate}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
    </nav>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [serverBranchName, setServerBranchName] = useState<string | null>(null);
  const [serverActiveMembers, setServerActiveMembers] = useState<number | null>(null);
  const [serverAlerts, setServerAlerts] = useState({ billing: false, maintenance: false, leads: false });
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [branchSubmitting, setBranchSubmitting] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);

  const headerMenusRef = useRef<HTMLDivElement>(null);

  const {
    loading,
    user,
    authenticated,
    mustChangePassword,
    online,
    capacity,
    branchName: sessionBranchName,
    branches,
    switchBranch,
    createBranch,
    logout,
    apiFetch,
  } = useSession();
  const demoStore = useDemoStore();
  const { hasUpdate, applyUpdate } = useServiceWorkerUpdate();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const { prefs, updatePrefs } = useCustomization();
  const demo = isDemoMode();
  const ownerAlerts = useOwnerAlerts();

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
    const deskRole = user?.role === "owner" || user?.role === "manager" || user?.role === "reception";
    if (demo || !authenticated || !deskRole) return;
    let active = true;
    void apiFetch<{
      branchName: string;
      activeMembers: number;
      outstandingMinor: number;
      overdueMaintenanceCount?: number;
      followUpsDueTodayCount?: number;
    }>("/api/v1/overview")
      .then(({ data }) => {
        if (!active) return;
        setServerBranchName(data.branchName);
        setServerActiveMembers(data.activeMembers);
        setServerAlerts({
          billing: data.outstandingMinor > 0,
          maintenance: Boolean(data.overdueMaintenanceCount),
          leads: Boolean(data.followUpsDueTodayCount),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, user?.role]);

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
      if (headerMenusRef.current && !headerMenusRef.current.contains(e.target as Node)) {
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

  useEffect(() => {
    if (typeof window === "undefined") return;
    const standaloneQuery = window.matchMedia("(display-mode: standalone)");
    const onDisplayModeChange = (e: MediaQueryListEvent) => setIsStandalone(e.matches);
    const rafId = window.requestAnimationFrame(() => setIsStandalone(standaloneQuery.matches));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };
    standaloneQuery.addEventListener("change", onDisplayModeChange);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.cancelAnimationFrame(rafId);
      standaloneQuery.removeEventListener("change", onDisplayModeChange);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setInstallPrompt(null);
    }
  };

  const handleSignOut = async () => {
    setAvatarOpen(false);
    await logout();
  };

  const role = demo ? demoStore.state.activeRole : (user?.role ?? null);
  const isStaff = role === "owner" || role === "manager" || role === "reception";
  const canViewMaintenance = role === "owner" || role === "manager" || role === "trainer";
  const homeHref = !demo && (role === "trainer" || role === "member") ? "/portal" : "/overview";
  const resolvedTagline = prefs.brandTagline.trim() || "BUSINESS, IN MOTION";
  // Screen-level role check (route-access.ts). The home screen always opens; the server still authorises every call.
  const routeForbidden =
    (demo || authenticated) && !isPublicPath && pathname !== homeHref && !canAccessRoute(pathname, role);

  const activeOwnerId = ownerOf(pathname)?.id ?? null;
  const mobileItems = mobileShortcuts({ role, demo });
  const toggleSidebar = () =>
    updatePrefs((prev) => ({ ...prev, nav: { ...prev.nav, sidebarCollapsed: !prev.nav.sidebarCollapsed } }));

  const roleDestinations = commandEntries({ role, demo });
  const quickNeedle = quickQuery.trim().toLowerCase();
  const quickRoutes = !quickNeedle
    ? roleDestinations
    : roleDestinations.filter(
        (item) =>
          item.label.toLowerCase().includes(quickNeedle) ||
          item.category.toLowerCase().includes(quickNeedle) ||
          item.keywords.toLowerCase().includes(quickNeedle) ||
          item.href.toLowerCase().includes(quickNeedle),
      );

  const runMemberSearch = () => {
    const q = quickQuery.trim();
    setSearchOpen(false);
    setQuickQuery("");
    if (!q) return;
    router.push(`/members?q=${encodeURIComponent(q)}`);
  };

  const handleQuickMemberSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickQuery.trim();
    setSearchOpen(false);
    setQuickQuery("");
    if (!q) return;
    if (quickRoutes[0]) {
      router.push(quickRoutes[0].href);
      return;
    }
    if (isStaff || role === "trainer") {
      router.push(`/members?q=${encodeURIComponent(q)}`);
    }
  };

  const blockProtectedRender =
    !demo && !isPublicPath && (loading || !authenticated || (mustChangePassword && pathname !== "/my-account"));

  const demoActiveMembers = demoStore.state.members.filter(
    (m) => demoStore.getDerivedMemberStatus(m.id) === "active",
  ).length;
  const demoOpenInvoicesCount = demoStore.state.invoices.filter(
    (i) => i.status !== "void" && demoStore.getInvoiceOutstandingMinor(i.id) > 0,
  ).length;
  const demoDueRenewalsCount = demoStore.state.memberships.filter(
    (ms) => ms.status === "expired" || (ms.status === "active" && ms.endDate <= demoStore.state.todayGymDay),
  ).length;
  const demoAttentionCount = (demoOpenInvoicesCount > 0 ? 1 : 0) + (demoDueRenewalsCount > 0 ? 1 : 0);

  const workspaceName = demo
    ? demoStore.state.branch.name
    : (sessionBranchName ?? serverBranchName ?? "Forge Flagship");
  const activeMembersCount = demo ? demoActiveMembers : serverActiveMembers;
  const serverAttentionCount =
    (serverAlerts.billing ? 1 : 0) +
    (canViewMaintenance && serverAlerts.maintenance ? 1 : 0) +
    (isStaff && serverAlerts.leads ? 1 : 0);
  const attentionCount = (demo ? demoAttentionCount : serverAttentionCount) + ownerAlerts.lines.length;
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
      <div className="flex min-h-screen flex-col text-[var(--color-text-primary)]">
        {!online ? (
          <div
            role="alert"
            className="flex items-center justify-center gap-2 border-b border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] px-4 py-2 text-xs font-semibold text-[var(--color-danger-text)]"
          >
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>You are offline. This action needs a connection.</span>
          </div>
        ) : null}

        <header className="border-b border-[var(--color-border)] glass-navigation px-4 py-3 sm:px-6">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <Link href={authenticated ? homeHref : "/login"} className="flex items-center gap-2.5">
              <span className="font-display flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)] text-base font-extrabold text-[var(--color-text-primary)]">
                f<span className="text-[var(--color-accent-text)]">.</span>
              </span>
              <div>
                <p className="font-display text-base leading-none font-extrabold tracking-tight">
                  forge<span className="text-[var(--color-accent-text)]">.</span>
                </p>
                <p className="mt-0.5 text-[9px] font-semibold tracking-[0.16em] text-[var(--color-text-secondary)] uppercase">
                  BUSINESS, IN MOTION
                </p>
              </div>
            </Link>

            <div className="flex items-center gap-2 text-xs">
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-1 text-[var(--color-text-primary)]">
                <ThemeIcon className="h-3.5 w-3.5 text-[var(--color-text-secondary)]" aria-hidden="true" />
                <select
                  aria-label="Theme preference"
                  value={themeMode}
                  onChange={(e) => setThemeMode(e.target.value as ForgeThemeMode)}
                  className="bg-transparent text-xs font-medium text-[var(--color-text-primary)] focus:outline-none"
                >
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                  <option value="system">System</option>
                </select>
              </label>
              <span className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider uppercase">
                {demo ? "DEMO" : "SERVER"}
              </span>
            </div>
          </div>
        </header>

        <main className="mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col justify-center px-4 py-8 sm:px-6">
          {children}
        </main>

        <footer className="border-t border-[var(--color-border)] px-4 py-3 text-center text-[11px] text-[var(--color-text-secondary)]">
          {workspaceName} · Single-origin secure session
        </footer>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col text-[var(--color-text-primary)]">
      {!online ? (
        <div
          role="alert"
          className="flex items-center justify-center gap-2 border-b border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] px-4 py-2 text-xs font-semibold text-[var(--color-danger-text)]"
        >
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>You are offline. This action needs a connection.</span>
        </div>
      ) : null}

      {capacity ? <CapacityBanner notice={capacity} /> : null}

      {hasUpdate ? (
        <div
          role="status"
          className="flex items-center justify-center gap-3 border-b border-[var(--color-border)] bg-[var(--color-bg-surface)] px-4 py-2 text-xs"
        >
          <span>A new version of Forge is ready.</span>
          <button
            type="button"
            onClick={applyUpdate}
            className="font-semibold text-[var(--color-accent-text)] underline"
          >
            Reload to update
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 w-full min-w-0 flex-1">
        {/* Receded Desktop Left Sidebar */}
        <aside
          className={cn(
            "hidden shrink-0 flex-col border-r border-[var(--color-border)] glass-navigation py-4 transition-[width] duration-200 lg:sticky lg:top-0 lg:flex lg:max-h-screen",
            prefs.nav.sidebarCollapsed ? "w-[68px] px-2" : "w-60 px-3 xl:w-[260px]",
          )}
        >
          {prefs.nav.sidebarCollapsed ? (
            <div className="flex flex-col items-center gap-2.5 pb-3">
              <Link
                href={homeHref}
                title="Forge"
                className="font-display inline-flex items-baseline text-xl font-extrabold tracking-tight text-[var(--color-text-primary)]"
              >
                f<span className="text-[var(--color-accent-text)]">.</span>
              </Link>
              <CollapseToggle collapsed onToggle={toggleSidebar} name="sidebar" controls="forge-primary-nav" />
            </div>
          ) : (
            <div className="flex items-start justify-between gap-2 px-2.5 pb-3">
              <div className="min-w-0">
                <Link
                  href={homeHref}
                  className="font-display inline-flex items-baseline gap-1 text-xl font-extrabold tracking-tight text-[var(--color-text-primary)]"
                >
                  <span>
                    forge<span className="text-[var(--color-accent-text)]">.</span>
                  </span>
                </Link>
                <p className="mt-0.5 truncate text-xs font-semibold tracking-[0.12em] text-[var(--color-text-secondary)] uppercase">
                  {resolvedTagline}
                </p>
              </div>
              <CollapseToggle collapsed={false} onToggle={toggleSidebar} name="sidebar" controls="forge-primary-nav" />
            </div>
          )}

          <div className={cn("mt-2 min-h-0 flex-1 overflow-y-auto", prefs.nav.sidebarCollapsed ? "" : "pr-1")}>
            <NavLinks
              id="forge-primary-nav"
              pathname={pathname}
              role={role}
              demo={demo}
              collapsed={Boolean(prefs.nav.sidebarCollapsed)}
            />
          </div>

          <div
            className={cn(
              "mt-3 border-t border-[var(--color-border)] pt-3 pb-4",
              prefs.nav.sidebarCollapsed ? "flex justify-center px-1" : "px-2.5",
            )}
          >
            {prefs.nav.sidebarCollapsed ? (
              <span
                title={`${online ? "Live sync" : "Offline"} · ${demo ? "DEMO" : "SERVER"}`}
                className={cn(
                  "h-2 w-2 rounded-full",
                  online ? "bg-[var(--color-success)]" : "bg-[var(--color-danger)]",
                )}
              />
            ) : (
              <div className="flex items-center justify-between text-xs text-[var(--color-text-secondary)]">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      online ? "bg-[var(--color-success)]" : "bg-[var(--color-danger)]",
                    )}
                    aria-hidden="true"
                  />
                  <span>{online ? "Live sync" : "Offline"}</span>
                </span>
                <span className="font-mono text-xs uppercase">{demo ? "DEMO" : "SERVER"}</span>
              </div>
            )}
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex min-w-0 flex-1 flex-col pb-16 lg:pb-0">
          {/* Desktop 60px Top Navigation Bar */}
          <header
            ref={headerMenusRef}
            className="sticky top-0 z-20 hidden min-h-[60px] flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] glass-navigation px-5 py-1.5 lg:flex"
          >
            {/* LEFT: Workspace Selector */}
            <div className="relative flex shrink-0 items-center gap-2">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={workspaceOpen}
                onClick={() => {
                  setWorkspaceOpen((o) => !o);
                  setNotifOpen(false);
                  setAvatarOpen(false);
                }}
                className="flex items-center gap-2 rounded-xl border border-transparent px-2 py-1 text-left transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-bg-subtle)]"
              >
                <span className="font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-xs font-bold text-[var(--color-accent-text)]">
                  {workspaceName.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-[var(--color-text-primary)]">
                      {workspaceName}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  </div>
                  <p className="flex items-center gap-1.5 text-[11px] text-[var(--color-text-secondary)]">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        online ? "bg-[var(--color-success)]" : "bg-[var(--color-danger)]",
                      )}
                      aria-hidden="true"
                    />
                    <span className="tabular-nums">
                      {activeMembersCount !== null ? `${activeMembersCount} active` : "Active workspace"}
                      {!demo && branches.length > 1 ? ` · ${branches.length} branches` : ""}
                    </span>
                  </p>
                </div>
              </button>

              {workspaceOpen ? (
                <div className="absolute top-full left-0 z-50 mt-2 max-h-[calc(100vh-5rem)] w-80 overflow-y-auto rounded-2xl border border-[var(--color-border-strong)] glass-popover p-2.5 shadow-2xl">
                  <div className="flex items-center justify-between px-2 py-1.5">
                    <div>
                      <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                        {demo ? workspaceName : "Gym Branches"}
                      </p>
                      <p className="text-[11px] text-[var(--color-text-secondary)]">
                        {demo
                          ? "Demo sandbox workspace"
                          : `${branches.length || 1} accessible ${branches.length === 1 ? "location" : "locations"}`}
                      </p>
                    </div>
                    {!demo && role === "owner" ? (
                      <button
                        type="button"
                        onClick={() => {
                          setNewBranchOpen((v) => !v);
                          setBranchError(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-1 text-[11px] font-semibold text-[var(--color-accent-text)] hover:border-[var(--color-border-strong)]"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        <span>New branch</span>
                      </button>
                    ) : null}
                  </div>

                  {!demo && newBranchOpen && role === "owner" ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newBranchName.trim()) return;
                        setBranchSubmitting(true);
                        setBranchError(null);
                        try {
                          const created = await createBranch({ name: newBranchName.trim() });
                          setNewBranchName("");
                          setNewBranchOpen(false);
                          await switchBranch(created.id);
                        } catch (err) {
                          setBranchError(err instanceof Error ? err.message : "Failed to create branch.");
                        } finally {
                          setBranchSubmitting(false);
                        }
                      }}
                      className="my-2 space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5"
                    >
                      <label
                        htmlFor="new-branch-name"
                        className="block text-[11px] font-medium text-[var(--color-text-secondary)]"
                      >
                        Create &amp; switch to branch
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          id="new-branch-name"
                          required
                          placeholder="e.g. Forge Downtown"
                          value={newBranchName}
                          onChange={(e) => setNewBranchName(e.target.value)}
                          className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-xs text-[var(--color-text-primary)]"
                        />
                        <button
                          type="submit"
                          disabled={branchSubmitting}
                          className="h-8 rounded-lg bg-[var(--color-accent)] px-2.5 text-xs font-semibold text-[var(--color-accent-ink)] disabled:opacity-50"
                        >
                          {branchSubmitting ? "..." : "Add"}
                        </button>
                      </div>
                      {branchError ? (
                        <p className="text-[11px] text-[var(--color-danger-text)]">{branchError}</p>
                      ) : null}
                    </form>
                  ) : null}

                  {!demo && branches.length > 0 ? (
                    <div className="my-1.5 max-h-52 space-y-1 overflow-y-auto border-t border-[var(--color-border)] pt-1.5">
                      {branches.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          disabled={branchSubmitting}
                          onClick={async () => {
                            if (b.isCurrent) {
                              setWorkspaceOpen(false);
                              return;
                            }
                            setBranchSubmitting(true);
                            try {
                              await switchBranch(b.id);
                            } finally {
                              setBranchSubmitting(false);
                            }
                          }}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                            b.isCurrent
                              ? "bg-[var(--color-accent-soft)] text-[var(--color-text-primary)]"
                              : "hover:bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]",
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <Building2
                              className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]"
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-[var(--color-text-primary)]">{b.name}</p>
                              <p className="text-[10px] text-[var(--color-text-secondary)] tabular-nums">
                                {b.activeMembers} active · {b.staffCount} staff · {b.currency}
                              </p>
                            </div>
                          </div>
                          {b.isCurrent ? (
                            <Check
                              className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]"
                              aria-hidden="true"
                            />
                          ) : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* CENTER: Universal Command Search */}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Universal search command palette"
              className="flex h-10 min-w-0 flex-1 max-w-lg items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3.5 text-sm text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Search members, classes, invoices...</span>
              </span>
              <kbd className="shrink-0 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-mono text-xs text-[var(--color-text-secondary)]">
                ⌘ K
              </kbd>
            </button>

            {/* RIGHT: Notifications, + Add member, Avatar Menu */}
            <div className="flex shrink-0 items-center gap-2.5">
              {!isStandalone && installPrompt ? (
                <button
                  type="button"
                  onClick={() => void handleInstallApp()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)] px-3 text-sm font-semibold text-[var(--color-accent-text)] hover:bg-[var(--color-bg-hover)]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Install app</span>
                </button>
              ) : null}

              {/* Notification Center */}
              <div className="relative">
                <button
                  type="button"
                  aria-label="Notification center"
                  aria-expanded={notifOpen}
                  onClick={() => {
                    if (!notifOpen) ownerAlerts.refresh();
                    setNotifOpen((o) => !o);
                    setWorkspaceOpen(false);
                    setAvatarOpen(false);
                  }}
                  className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)]"
                >
                  <Bell className="h-4 w-4" aria-hidden="true" />
                  {attentionCount > 0 ? (
                    <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-danger-solid)] px-1 text-[10px] font-bold text-[var(--color-danger-ink)]">
                      {attentionCount}
                    </span>
                  ) : null}
                </button>

                {notifOpen ? (
                  <div className="absolute right-0 z-50 mt-2 max-h-[calc(100vh-5rem)] w-72 overflow-y-auto rounded-2xl border border-[var(--color-border-strong)] glass-popover p-3 shadow-2xl">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-xs font-semibold text-[var(--color-text-primary)]">Notifications</p>
                      <span className="text-[11px] text-[var(--color-text-secondary)]">
                        {online ? "Live" : "Offline"}
                      </span>
                    </div>
                    {ownerAlerts.enabled ? (
                      <div className="mb-2 space-y-1.5 border-b border-[var(--color-border)] pb-2 text-xs">
                        <div className="flex items-center justify-between">
                          <p className="text-[11px] font-semibold tracking-wide text-[var(--color-text-secondary)] uppercase">
                            Owner alerts
                          </p>
                          <Link
                            href="/settings/desk#alerts"
                            onClick={() => setNotifOpen(false)}
                            className="text-[11px] font-medium text-[var(--color-accent-text)] hover:underline"
                          >
                            Manage
                          </Link>
                        </div>
                        {ownerAlerts.lines.length > 0 ? (
                          ownerAlerts.lines.map((line) => (
                            <Link
                              key={line.kind}
                              href={line.href}
                              onClick={() => setNotifOpen(false)}
                              className={cn(
                                "block rounded-lg border-l-2 bg-[var(--color-bg-subtle)] px-2.5 py-2 hover:bg-[var(--color-bg-hover)]",
                                line.tone === "danger"
                                  ? "border-l-[var(--color-danger)]"
                                  : "border-l-[var(--color-warning)]",
                              )}
                            >
                              <span className="block font-semibold text-[var(--color-text-primary)]">{line.title}</span>
                              <span className="block text-[11px] text-[var(--color-text-secondary)]">
                                {line.detail}
                              </span>
                            </Link>
                          ))
                        ) : (
                          <p className="rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 text-[var(--color-text-secondary)]">
                            No owner alerts right now.
                          </p>
                        )}
                      </div>
                    ) : null}
                    <div className="space-y-1.5 text-xs">
                      {isStaff ? (
                        attentionCount > 0 ? (
                          <>
                            {(demo ? demoOpenInvoicesCount > 0 : serverAlerts.billing) ? (
                              <Link
                                href="/billing"
                                onClick={() => setNotifOpen(false)}
                                className="block rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 hover:bg-[var(--color-bg-hover)]"
                              >
                                Review open invoices &amp; dues →
                              </Link>
                            ) : null}
                            {(demo ? demoDueRenewalsCount > 0 : serverAlerts.billing) ? (
                              <Link
                                href="/renewals"
                                onClick={() => setNotifOpen(false)}
                                className="block rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 hover:bg-[var(--color-bg-hover)]"
                              >
                                Check upcoming membership renewals →
                              </Link>
                            ) : null}
                            {!demo && serverAlerts.leads ? (
                              <Link
                                href="/leads?followUpDue=true"
                                onClick={() => setNotifOpen(false)}
                                className="block rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 hover:bg-[var(--color-bg-hover)]"
                              >
                                Review lead follow-ups due today →
                              </Link>
                            ) : null}
                            {!demo && canViewMaintenance && serverAlerts.maintenance ? (
                              <Link
                                href="/assets"
                                onClick={() => setNotifOpen(false)}
                                className="block rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 hover:bg-[var(--color-bg-hover)]"
                              >
                                Resolve overdue equipment maintenance →
                              </Link>
                            ) : null}
                          </>
                        ) : (
                          <p className="rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 text-[var(--color-text-secondary)]">
                            All caught up — no pending alerts.
                          </p>
                        )
                      ) : (
                        <Link
                          href="/classes"
                          onClick={() => setNotifOpen(false)}
                          className="block rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 hover:bg-[var(--color-bg-hover)]"
                        >
                          View upcoming classes →
                        </Link>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>

              <Link
                href="/settings"
                aria-label="Settings"
                title="Settings"
                className={cn(
                  "inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors",
                  activeOwnerId === "settings"
                    ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                    : "border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)]",
                )}
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
              </Link>

              {isStaff ? (
                <Link
                  href="/members/new"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--color-accent)] px-3.5 text-sm font-semibold text-[var(--color-accent-ink)] transition-colors hover:bg-[var(--color-accent-hover)]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add member</span>
                </Link>
              ) : null}

              {/* Avatar Menu */}
              <div className="relative">
                <button
                  type="button"
                  aria-label="Account menu"
                  aria-expanded={avatarOpen}
                  onClick={() => {
                    setAvatarOpen((o) => !o);
                    setWorkspaceOpen(false);
                    setNotifOpen(false);
                  }}
                  className="flex h-9 items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 hover:border-[var(--color-border-strong)]"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--color-accent)] text-[10px] font-bold text-[var(--color-accent-ink)]">
                    {accountInitials}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--color-text-secondary)]" aria-hidden="true" />
                </button>

                {avatarOpen ? (
                  <div className="absolute right-0 z-50 mt-2 max-h-[calc(100vh-5rem)] w-76 overflow-y-auto rounded-2xl border border-[var(--color-border-strong)] glass-popover p-2.5 shadow-2xl">
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-xs font-bold text-[var(--color-accent-ink)]">
                          {accountInitials}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[var(--color-text-primary)]">
                            {accountName}
                          </p>
                          <p className="truncate text-[11px] text-[var(--color-text-secondary)] capitalize">
                            {accountSub}
                          </p>
                        </div>
                      </div>
                      <Link
                        href="/settings"
                        onClick={() => setAvatarOpen(false)}
                        className="shrink-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--color-accent-text)] transition-colors hover:border-[var(--color-accent)]"
                      >
                        All Settings
                      </Link>
                    </div>

                    <div
                      className="mt-2 grid grid-cols-3 gap-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-1"
                      role="group"
                      aria-label="Color theme"
                    >
                      {(
                        [
                          { id: "dark" as const, label: "Dark", Icon: Moon },
                          { id: "light" as const, label: "Light", Icon: Sun },
                          { id: "system" as const, label: "System", Icon: Monitor },
                        ] as const
                      ).map(({ id, label, Icon }) => {
                        const active = themeMode === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setThemeMode(id)}
                            className={cn(
                              "inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition-colors",
                              active
                                ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
                                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
                            )}
                          >
                            <Icon className="h-3 w-3" aria-hidden="true" />
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {visibleSections(SETTINGS_MENU, "/settings", { role, demo })
                      .filter((section) => section.title !== "Overview")
                      .map((section) => (
                        <React.Fragment key={section.title}>
                          <p className="mt-2.5 px-2 pb-1 text-[10px] font-semibold tracking-wider text-[var(--color-text-secondary)] uppercase">
                            {section.title}
                          </p>
                          <div className="space-y-0.5">
                            {section.items.map((item) => {
                              const Icon = item.icon;
                              const badge =
                                item.id === "locations" && !demo && branches.length > 1
                                  ? String(branches.length)
                                  : null;
                              return (
                                <Link
                                  key={item.id}
                                  href={item.href}
                                  onClick={() => setAvatarOpen(false)}
                                  aria-current={pathname === item.href ? "page" : undefined}
                                  className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs hover:bg-[var(--color-bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)]"
                                >
                                  <span className="flex min-w-0 items-center gap-2.5">
                                    <Icon
                                      className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]"
                                      aria-hidden="true"
                                    />
                                    <span className="min-w-0">
                                      <span className="block font-medium text-[var(--color-text-primary)]">
                                        {item.label}
                                      </span>
                                      <span className="block truncate text-[10px] text-[var(--color-text-secondary)]">
                                        {item.description}
                                      </span>
                                    </span>
                                  </span>
                                  {badge ? (
                                    <span className="rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-accent-text)] tabular-nums">
                                      {badge}
                                    </span>
                                  ) : (
                                    <ChevronRight
                                      className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]"
                                      aria-hidden="true"
                                    />
                                  )}
                                </Link>
                              );
                            })}
                          </div>
                        </React.Fragment>
                      ))}

                    {!demo && authenticated ? (
                      <>
                        <div className="my-2 border-t border-[var(--color-border)]" />
                        <button
                          type="button"
                          onClick={handleSignOut}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--color-danger-text)] hover:bg-[var(--color-danger-bg)]/60"
                        >
                          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Logout</span>
                        </button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </header>

          {demo ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-center gap-3 border-b border-[var(--color-warning)]/25 bg-[var(--color-warning-bg)] px-4 py-1.5 text-xs font-medium text-[var(--color-warning-text)]"
            >
              <span>Demo — fictional data. Nothing here is saved to a real system.</span>
              <label className="inline-flex items-center gap-1.5">
                <span>Role:</span>
                <select
                  aria-label="Demo role"
                  value={demoStore.state.activeRole}
                  onChange={(e) => demoStore.setActiveRole(e.target.value as Role)}
                  className="rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 py-0.5 text-xs text-[var(--color-text-primary)]"
                >
                  <option value="owner">Owner</option>
                  <option value="manager">Manager</option>
                  <option value="reception">Reception</option>
                </select>
              </label>
              <button
                type="button"
                onClick={demoStore.resetDemo}
                className="inline-flex items-center gap-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-0.5 font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset demo</span>
              </button>
            </div>
          ) : null}

          {/* Mobile Sticky Top Header */}
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[var(--color-border)] glass-navigation px-4 lg:hidden">
            <div className="flex min-w-0 items-center gap-2">
              <Link
                href={homeHref}
                className="font-display text-lg font-extrabold tracking-tight text-[var(--color-text-primary)]"
              >
                forge<span className="text-[var(--color-accent-text)]">.</span>
              </Link>
              <span className="truncate text-xs font-medium text-[var(--color-text-secondary)]">· {workspaceName}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Search command palette"
                onClick={() => setSearchOpen(true)}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)]"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Theme: ${themeMode} (switch)`}
                onClick={() => setThemeMode(themeMode === "dark" ? "light" : themeMode === "light" ? "system" : "dark")}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)]"
              >
                <ThemeIcon className="h-4 w-4" aria-hidden="true" />
              </button>
              <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
                <Dialog.Trigger asChild>
                  <button
                    type="button"
                    aria-label="Open navigation menu"
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)]"
                  >
                    <Menu className="h-5 w-5" aria-hidden="true" />
                  </button>
                </Dialog.Trigger>
                <Dialog.Portal>
                  <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-scrim)]/60" />
                  <Dialog.Content
                    aria-label="Navigation menu"
                    className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-[var(--color-border)] glass-navigation p-4 shadow-xl"
                  >
                    <Dialog.Description className="sr-only">
                      Primary navigation links and branch switcher.
                    </Dialog.Description>
                    <div className="mb-3 flex items-start justify-between">
                      <div>
                        <Dialog.Title className="font-display text-lg font-extrabold tracking-tight">
                          forge<span className="text-[var(--color-accent-text)]">.</span>
                        </Dialog.Title>
                        <p className="mt-0.5 text-[10px] font-semibold tracking-[0.14em] text-[var(--color-text-secondary)] uppercase">
                          {resolvedTagline}
                        </p>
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
                          className="min-h-9 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-xs font-medium text-[var(--color-text-primary)]"
                        >
                          {branches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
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
                        <Link
                          href="/members/new"
                          onClick={() => setDrawerOpen(false)}
                          className="mb-2 flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--color-accent)] px-3 text-sm font-semibold text-[var(--color-accent-ink)]"
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          <span>Add member</span>
                        </Link>
                      ) : null}
                      <Link
                        href="/settings"
                        onClick={() => setDrawerOpen(false)}
                        className="mb-1 flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                      >
                        <Settings className="h-4 w-4" aria-hidden="true" />
                        <span>Settings</span>
                      </Link>
                      {!demo && authenticated ? (
                        <>
                          <Link
                            href="/settings/account"
                            onClick={() => setDrawerOpen(false)}
                            className="mb-1 flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                          >
                            <Shield className="h-4 w-4" aria-hidden="true" />
                            <span>Account &amp; Security</span>
                          </Link>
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

          <main className="@container mx-auto w-full min-w-0 max-w-[1280px] flex-1 p-4 sm:p-6">
            {blockProtectedRender ? (
              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-6 text-sm text-[var(--color-text-secondary)]">
                {loading ? "Checking session..." : "Redirecting to sign in..."}
              </div>
            ) : routeForbidden ? (
              <section
                aria-labelledby="route-forbidden-title"
                className="mx-auto max-w-lg rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-6"
              >
                <h1 id="route-forbidden-title" className="font-display text-lg font-bold">
                  You don&apos;t have access to this page
                </h1>
                <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
                  Your role ({role ?? "signed out"}) can&apos;t open this page. Ask an owner if you need it.
                </p>
                <Link
                  href={homeHref}
                  className="mt-4 inline-flex min-h-10 items-center rounded-lg bg-[var(--color-accent)] px-4 text-sm font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]"
                >
                  Go to home
                </Link>
              </section>
            ) : (
              children
            )}
          </main>
        </div>
      </div>

      {/* Linear-style Universal Command Palette */}
      <Dialog.Root open={searchOpen} onOpenChange={setSearchOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
          <Dialog.Content className="fixed top-12 left-1/2 z-50 max-h-[calc(100vh-4rem)] w-[92vw] max-w-xl -translate-x-1/2 overflow-y-auto rounded-2xl border border-[var(--color-border)] glass-popover p-4 shadow-2xl sm:top-20">
            <Dialog.Description className="sr-only">
              Search destinations across Forge or find members by name, phone, or code.
            </Dialog.Description>
            <div className="mb-3 flex items-center justify-between">
              <Dialog.Title className="font-display text-sm font-semibold text-[var(--color-text-primary)]">
                Command Palette
              </Dialog.Title>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close search dialog"
                  className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </Dialog.Close>
            </div>
            <form onSubmit={handleQuickMemberSearch} className="flex gap-2">
              <input
                type="text"
                autoFocus
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="Search members, payments, classes, trainers..."
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2 text-sm text-[var(--color-text-primary)]"
              />
              {quickQuery.trim() && (isStaff || role === "trainer") ? (
                <button
                  type="button"
                  onClick={runMemberSearch}
                  className="min-h-11 shrink-0 rounded-xl bg-[var(--color-accent)] px-3.5 text-xs font-semibold text-[var(--color-accent-ink)]"
                >
                  Find member
                </button>
              ) : null}
            </form>
            {quickRoutes.length === 0 ? (
              <p className="mt-3 rounded-xl border border-dashed border-[var(--color-border)] px-3 py-4 text-center text-xs text-[var(--color-text-secondary)]">
                {isStaff || role === "trainer"
                  ? `No page named "${quickQuery.trim()}". Press Enter to search members.`
                  : `No destinations match "${quickQuery.trim()}".`}
              </p>
            ) : (
              <ul className="forge-scroll mt-3 max-h-72 space-y-1 overflow-y-auto pr-1">
                {quickRoutes.slice(0, 12).map((item) => (
                  <li key={`${item.category}-${item.href}`}>
                    <Link
                      href={item.href}
                      onClick={() => {
                        setSearchOpen(false);
                        setQuickQuery("");
                      }}
                      className="flex items-center justify-between rounded-xl px-3 py-2 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                    >
                      <span className="flex items-center gap-2.5">
                        <span className="rounded-md bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-text-secondary)]">
                          {item.category}
                        </span>
                        <span>{item.label}</span>
                      </span>
                      <span className="text-xs font-medium text-[var(--color-text-secondary)]">Open →</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile shortcuts"
        style={{ gridTemplateColumns: `repeat(${mobileItems.length + 1}, minmax(0, 1fr))` }}
        className="fixed inset-x-0 bottom-0 z-30 grid h-16 border-t border-[var(--color-border)] glass-navigation lg:hidden"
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
                "flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium",
                active ? "text-[var(--color-accent-text)]" : "text-[var(--color-text-secondary)]",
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
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[var(--color-text-secondary)]"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
