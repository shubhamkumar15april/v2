"use client";

import { useCan } from "@/shared/auth/access";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "../auth/session-context";
import { isDemoMode } from "../config/mode";
import {
  type MyPreferences,
  getMyPreferences,
  resetMyPreferences,
  saveBranchPreferences,
  saveMyPreferences,
} from "../api/preferences";
import { useTheme } from "../theme/theme-context";
import { themeColorProperty, type ThemeColor } from "../theme/appearance";
import {
  createDefaultPreferences,
  normalizePreferences,
  resolveThemeOverrides,
  ROLE_PRESETS,
  type RolePresetId,
  type SectionViewKey,
  type SectionViewPreference,
  type WorkspacePreferences,
} from "./preferences-model";

export * from "./preferences-model";

function getStorageKey(branchId: string | null, userId?: string | null): string {
  const mode = isDemoMode() ? "demo" : "server";
  return `forge.workspace.prefs.v1.${mode}.${branchId ?? "default"}.${userId ?? "local"}`;
}

function readStoredPrefs(key: string, fallbackBase: WorkspacePreferences): WorkspacePreferences {
  if (typeof window === "undefined") return fallbackBase;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallbackBase;
    return normalizePreferences(JSON.parse(raw), fallbackBase);
  } catch {
    return fallbackBase;
  }
}

interface CustomizationContextValue {
  prefs: WorkspacePreferences;
  branchDefaults: WorkspacePreferences | null;
  hasPersonalOverride: boolean;
  savingBranchDefaults: boolean;
  updatePrefs: (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => void;
  updateSectionView: (key: SectionViewKey, patch: Partial<SectionViewPreference>) => void;
  resetSectionView: (key: SectionViewKey) => void;
  applyRolePreset: (preset: RolePresetId) => void;
  resetPrefs: () => void;
  saveAsBranchDefaults: () => Promise<void>;
  getSectionView: (key: SectionViewKey) => SectionViewPreference;
}

const CustomizationContext = createContext<CustomizationContextValue | null>(null);

/** The branch defaults, and what this user sees: their own override on top, when they have one. */
function resolveMyPreferences(data: MyPreferences): { branch: WorkspacePreferences; own: WorkspacePreferences | null } {
  const parse = (json: string | null | undefined): unknown => JSON.parse(json || "{}") as unknown;
  let branch = createDefaultPreferences();
  try {
    branch = normalizePreferences(parse(data.branchPreferencesJson));
  } catch {
    // Malformed JSON: the built-in defaults.
  }
  if (!data.hasPersonalOverride) return { branch, own: branch };
  try {
    return { branch, own: normalizePreferences(parse(data.preferencesJson), branch) };
  } catch {
    return { branch, own: null };
  }
}

export function CustomizationProvider({ children }: { children: React.ReactNode }) {
  const { authenticated, branchId, user, apiFetch, startPreferences } = useSession();
  const can = useCan();
  const { resolved: resolvedTheme } = useTheme();
  const demo = isDemoMode();

  const [branchDefaultsState, setBranchDefaultsState] = useState<{ key: string; prefs: WorkspacePreferences } | null>(
    null,
  );
  const [hasOverrideState, setHasOverrideState] = useState<{ key: string; val: boolean } | null>(null);
  const [localOverride, setLocalOverride] = useState<{ key: string; prefs: WorkspacePreferences } | null>(null);
  const [savingBranchDefaults, setSavingBranchDefaults] = useState(false);
  const syncTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef<{ key: string; prefs: WorkspacePreferences } | null>(null);

  const storageKey = getStorageKey(demo ? "demo" : branchId, demo ? "demo" : user?.id);
  const startResolved = useMemo(
    () => (!demo && authenticated && startPreferences ? resolveMyPreferences(startPreferences) : null),
    [authenticated, demo, startPreferences],
  );
  const branchDefaults =
    branchDefaultsState && branchDefaultsState.key === storageKey ? branchDefaultsState.prefs : null;
  const hasPersonalOverride = Boolean(
    !demo && authenticated && hasOverrideState && hasOverrideState.key === storageKey && hasOverrideState.val,
  );

  useEffect(() => {
    if (demo || !authenticated || !branchId) return;
    let active = true;
    void getMyPreferences(apiFetch)
      .then((data) => {
        if (!active) return;
        const { branch, own } = resolveMyPreferences(data);
        setBranchDefaultsState({ key: storageKey, prefs: branch });
        setHasOverrideState({ key: storageKey, val: Boolean(data.hasPersonalOverride) });
        if (!own) return;
        const entry = { key: storageKey, prefs: own };
        latestStateRef.current = entry;
        setLocalOverride(entry);
        try {
          if (data.hasPersonalOverride) window.localStorage.setItem(storageKey, JSON.stringify(own));
          else window.localStorage.removeItem(storageKey);
        } catch {
          // Ignore storage quota errors
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, demo, storageKey]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [storageKey]);

  // Hydrate client localStorage after mount asynchronously to preserve SSR zero-mismatch
  useEffect(() => {
    if (!demo && (!authenticated || !branchId)) return;
    // Preferences that came with the app start are newer than this browser's copy.
    if (startResolved?.own && !branchDefaults) return;
    const base = branchDefaults ?? createDefaultPreferences();
    const timer = window.setTimeout(() => {
      const stored = readStoredPrefs(storageKey, base);
      const entry = { key: storageKey, prefs: stored };
      latestStateRef.current = entry;
      setLocalOverride(entry);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authenticated, branchDefaults, branchId, demo, startResolved, storageKey]);

  const effectivePrefs = useMemo(() => {
    if (localOverride && localOverride.key === storageKey) {
      return localOverride.prefs;
    }
    return startResolved?.own ?? branchDefaults ?? createDefaultPreferences();
  }, [branchDefaults, localOverride, startResolved, storageKey]);

  const appearance = effectivePrefs.theme[resolvedTheme];
  const accentPreset = effectivePrefs.accentPreset;
  useEffect(() => {
    const palette = resolveThemeOverrides(accentPreset, resolvedTheme, appearance.colors);
    const root = document.documentElement;
    const properties = Object.entries(palette) as [ThemeColor, string][];
    for (const [color, value] of properties) {
      root.style.setProperty(themeColorProperty(color), value);
    }
    if (appearance.transparency !== undefined) {
      root.style.setProperty("--glass-transparency", `${appearance.transparency}%`);
      root.setAttribute("data-custom-glass-transparency", "");
    }
    return () => {
      for (const [color] of properties) root.style.removeProperty(themeColorProperty(color));
      root.style.removeProperty("--glass-transparency");
      root.removeAttribute("data-custom-glass-transparency");
    };
  }, [accentPreset, appearance, resolvedTheme]);

  const persistServer = useCallback(
    (next: WorkspacePreferences, expectedKey: string) => {
      if (demo || !authenticated || !branchId) return;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        if (latestStateRef.current && latestStateRef.current.key !== expectedKey) return;
        void saveMyPreferences(apiFetch, JSON.stringify(next))
          .then(() => {
            setHasOverrideState({ key: expectedKey, val: true });
          })
          .catch(() => {
            // Keep localStorage copy even if network save fails transiently
          });
      }, 150);
    },
    [apiFetch, authenticated, branchId, demo],
  );

  const persistLocal = useCallback(
    (next: WorkspacePreferences) => {
      const entry = { key: storageKey, prefs: next };
      latestStateRef.current = entry;
      setLocalOverride(entry);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      }
      persistServer(next, storageKey);
    },
    [persistServer, storageKey],
  );

  const updatePrefs = useCallback(
    (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => {
      const refCurrent =
        latestStateRef.current && latestStateRef.current.key === storageKey ? latestStateRef.current.prefs : null;
      const current =
        refCurrent ??
        (localOverride && localOverride.key === storageKey
          ? localOverride.prefs
          : (branchDefaults ?? createDefaultPreferences()));
      const next = normalizePreferences(updater(current), current);
      persistLocal(next);
    },
    [branchDefaults, localOverride, persistLocal, storageKey],
  );

  const updateSectionView = useCallback(
    (key: SectionViewKey, patch: Partial<SectionViewPreference>) => {
      updatePrefs((prev) => ({
        ...prev,
        views: {
          ...prev.views,
          [key]: {
            ...prev.views[key],
            ...patch,
          },
        },
      }));
    },
    [updatePrefs],
  );

  const resetSectionView = useCallback(
    (key: SectionViewKey) => {
      const baseline = branchDefaults ?? createDefaultPreferences();
      updatePrefs((prev) => ({
        ...prev,
        views: {
          ...prev.views,
          [key]: { ...baseline.views[key] },
        },
      }));
    },
    [branchDefaults, updatePrefs],
  );

  const applyRolePreset = useCallback(
    (preset: RolePresetId) => {
      const spec = ROLE_PRESETS[preset];
      if (!spec) return;
      updatePrefs((prev) => spec.apply(prev));
    },
    [updatePrefs],
  );

  const resetPrefs = useCallback(() => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const baseline = branchDefaults ?? createDefaultPreferences();
    const entry = { key: storageKey, prefs: baseline };
    latestStateRef.current = entry;
    setLocalOverride(entry);
    setHasOverrideState({ key: storageKey, val: false });
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors
      }
    }
    if (!demo && authenticated && branchId) {
      void resetMyPreferences(apiFetch).catch(() => {});
    }
  }, [apiFetch, authenticated, branchDefaults, branchId, demo, storageKey]);

  const saveAsBranchDefaults = useCallback(async () => {
    if (demo || !authenticated || !can("settings.manage")) return;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    setSavingBranchDefaults(true);
    try {
      const normalized: WorkspacePreferences = {
        ...effectivePrefs,
        brandTagline: effectivePrefs.brandTagline.trim() || "BUSINESS, IN MOTION",
      };
      const json = JSON.stringify(normalized);
      await saveBranchPreferences(apiFetch, json);
      setBranchDefaultsState({ key: storageKey, prefs: normalized });
      const entry = { key: storageKey, prefs: normalized };
      latestStateRef.current = entry;
      setLocalOverride(entry);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(storageKey, json);
        } catch {
          // Ignore storage quota errors
        }
      }
    } finally {
      setSavingBranchDefaults(false);
    }
  }, [apiFetch, authenticated, demo, can, effectivePrefs, storageKey]);

  const getSectionView = useCallback((key: SectionViewKey) => effectivePrefs.views[key], [effectivePrefs]);

  const value = useMemo<CustomizationContextValue>(
    () => ({
      prefs: effectivePrefs,
      branchDefaults,
      hasPersonalOverride,
      savingBranchDefaults,
      updatePrefs,
      updateSectionView,
      resetSectionView,
      applyRolePreset,
      resetPrefs,
      saveAsBranchDefaults,
      getSectionView,
    }),
    [
      applyRolePreset,
      branchDefaults,
      effectivePrefs,
      getSectionView,
      hasPersonalOverride,
      resetPrefs,
      resetSectionView,
      saveAsBranchDefaults,
      savingBranchDefaults,
      updatePrefs,
      updateSectionView,
    ],
  );

  return <CustomizationContext.Provider value={value}>{children}</CustomizationContext.Provider>;
}

export function useCustomization(): CustomizationContextValue {
  const ctx = useContext(CustomizationContext);
  if (!ctx) {
    throw new Error("useCustomization must be used inside CustomizationProvider");
  }
  return ctx;
}

/** The customization context when a provider is mounted, else null (screens rendered on their own, as in tests). */
export function useOptionalCustomization(): CustomizationContextValue | null {
  return useContext(CustomizationContext);
}
