/**
 * The one member a typed or scanned lookup names exactly: a full member code, or a full phone number (with or without the
 * country code). Null for a name or a partial entry, where the desk picks from the list.
 */
export function exactLookup<T extends { memberCode: string; phone?: string | null }>(
  query: string,
  members: readonly T[],
): T | null {
  const text = query.trim();
  if (!text) return null;
  const code = members.filter((m) => m.memberCode.toLowerCase() === text.toLowerCase());
  if (code.length === 1) return code[0]!;
  const digits = text.replace(/\D/g, "");
  if (digits.length < 10 || /[a-z]/i.test(text)) return null;
  const phone = members.filter((m) => (m.phone ?? "").replace(/\D/g, "").endsWith(digits));
  return phone.length === 1 ? phone[0]! : null;
}
