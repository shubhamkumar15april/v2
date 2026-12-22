import { SETTINGS_DYNAMIC_SECTIONS, SettingsHub } from "@/modules/organization";

// Prerendered per section so the page works as a static export and with SSR (ADR 0005); unknown sections 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return SETTINGS_DYNAMIC_SECTIONS.map((section) => ({ section }));
}

export default async function SettingsSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  return <SettingsHub initialSection={section} />;
}
