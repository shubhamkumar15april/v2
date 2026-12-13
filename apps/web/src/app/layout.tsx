import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import "@/styles/globals.css";
import { SessionProvider } from "@/shared/auth/session-context";
import { AppShell } from "@/shared/layout/app-shell";
import { DemoStoreProvider } from "@/demo/demo-store";
import { ThemeProvider } from "@/shared/theme/theme-context";
import { CustomizationProvider } from "@/shared/customization/preferences";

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
  themeColor: "#16161C",
};

const THEME_INIT_SCRIPT = `
(function(){try{
  var m=localStorage.getItem('forge-theme')||'dark';
  var r=m==='system'?(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):(m==='light'?'light':'dark');
  document.documentElement.classList.remove('light','dark');
  document.documentElement.classList.add(r);
  document.documentElement.style.colorScheme=r;
}catch(e){document.documentElement.classList.add('dark');}})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body>
        <Script id="forge-theme-init" strategy="beforeInteractive">
          {THEME_INIT_SCRIPT}
        </Script>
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
