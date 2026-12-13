import { notFound } from "next/navigation";
import { SETTINGS_DYNAMIC_SECTIONS, type SettingsSectionId } from "@/components/settings/sections";
import { SettingsHub } from "@/components/settings/settings-hub";

export const dynamic = "force-dynamic";

export default async function SettingsSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  if (!SETTINGS_DYNAMIC_SECTIONS.includes(section as SettingsSectionId)) {
    notFound();
  }
  return <SettingsHub initialSection={section} />;
}
