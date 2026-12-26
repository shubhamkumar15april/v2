/**
 * Trainers do not see a member's phone, email or profile notes. The API sends those fields as `null` to them, so screens
 * leave the line out instead of claiming "No phone". Demo mode applies the same rule to the demo role.
 */
export function seesContactDetails(role: string | null | undefined): boolean {
  return role !== "trainer";
}

/** The profile subtitle: member code, then the contact details for roles that see them. */
export function memberSubtitle(
  member: { memberCode: string; phone?: string | null; email?: string | null },
  role: string | null | undefined,
): string {
  if (!seesContactDetails(role)) return member.memberCode;
  return `${member.memberCode} · ${member.phone ?? "No phone"} · ${member.email ?? "No email"}`;
}

/** The member search hint; a trainer's search matches on name and code only. */
export function memberSearchPlaceholder(role: string | null | undefined): string {
  return seesContactDetails(role)
    ? "Search name, phone, email, or code (e.g. M-000001)..."
    : "Search name or code (e.g. M-000001)...";
}
