import { notFound } from "next/navigation";
import { SETTINGS_DYNAMIC_SECTIONS, type SettingsSectionId } from "@/modules/organization";
import { SettingsHub } from "@/modules/organization";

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
