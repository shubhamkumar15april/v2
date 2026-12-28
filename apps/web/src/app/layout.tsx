import type { Metadata, Viewport } from "next";
import { fontVariables } from "@/styles/fonts";
import "@/styles/globals.css";
import { EARLY_SESSION_SCRIPT } from "@/shared/api/early-session";
import { SessionProvider } from "@/shared/auth/session-context";
import { isDemoMode, storageName } from "@/shared/config/mode";
import { AppShell } from "@/shared/layout/app-shell";
import { DemoStoreProvider } from "@/demo/demo-store";
import { ThemeProvider } from "@/shared/theme/theme-context";
import { CustomizationProvider } from "@/shared/customization/preferences";
import { FormErrors } from "@/shared/ui/form-errors";

export const metadata: Metadata = {
  title: {
    default: "Forge — Business, in Motion",
    template: "%s | Forge",
  },
  description: "Operational gym and fitness-centre management application",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Forge",
  },
};

export const viewport: Viewport = {
  themeColor: "#070B14",
};

const THEME_INIT_SCRIPT = `
(function(){try{
  var m=localStorage.getItem('${storageName("theme")}')||'dark';
  var r=m==='system'?(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):(m==='light'?'light':'dark');
  document.documentElement.classList.remove('light','dark');
  document.documentElement.classList.add(r);
  document.documentElement.style.colorScheme=r;
}catch(e){document.documentElement.classList.add('dark');}})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${fontVariables}`} suppressHydrationWarning>
      <head>
        {/* A plain script runs before the first paint; next/script would run later and flash the dark theme. */}
        <script id="forge-theme-init" dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* Asks who is signed in while the app's code still downloads. */}
        {isDemoMode() ? null : (
          <script id="forge-early-session" dangerouslySetInnerHTML={{ __html: EARLY_SESSION_SCRIPT }} />
        )}
      </head>
      <body>
        <FormErrors />
        <ThemeProvider>
          <SessionProvider>
            <DemoStoreProvider>
              <CustomizationProvider>
                <AppShell>{children}</AppShell>
              </CustomizationProvider>
            </DemoStoreProvider>
          </SessionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
