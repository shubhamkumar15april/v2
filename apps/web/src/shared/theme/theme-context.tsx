"use client";

import React, { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from "react";
import { storageName } from "../config/mode";
import type { ResolvedForgeTheme } from "./appearance";

export type ForgeThemeMode = "system" | "light" | "dark";
export type { ResolvedForgeTheme } from "./appearance";

interface ThemeContextValue {
  mode: ForgeThemeMode;
  resolved: ResolvedForgeTheme;
  setMode: (next: ForgeThemeMode) => void;
}

const STORAGE_KEY = storageName("theme");
const THEME_EVENT = "forge-theme-change";

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStoredMode(): ForgeThemeMode {
  if (typeof window === "undefined") return "dark";
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" || stored === "system" ? stored : "dark";
  } catch {
    return "dark";
  }
}

function subscribeMode(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(THEME_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(THEME_EVENT, callback);
  };
}

function readSystemTheme(): ResolvedForgeTheme {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function subscribeSystemTheme(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mq = window.matchMedia("(prefers-color-scheme: light)");
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
}

function applyDocumentTheme(resolved: ResolvedForgeTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const mode = useSyncExternalStore<ForgeThemeMode>(subscribeMode, readStoredMode, () => "dark");
  const systemTheme = useSyncExternalStore<ResolvedForgeTheme>(subscribeSystemTheme, readSystemTheme, () => "dark");

  const resolved: ResolvedForgeTheme = mode === "system" ? systemTheme : mode;

  useEffect(() => {
    // The first effect still carries the server's "dark"; read the saved mode, so a light page never flashes dark.
    const saved = readStoredMode();
    applyDocumentTheme(saved === "system" ? readSystemTheme() : saved);
  }, [resolved]);

  const setMode = useCallback((next: ForgeThemeMode) => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore restricted storage errors
      }
      window.dispatchEvent(new Event(THEME_EVENT));
    }
  }, []);

  return <ThemeContext.Provider value={{ mode, resolved, setMode }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
