import type { Portal } from "../api/portal";

export interface MemberChoice {
  id: string;
  memberCode: string;
  displayName: string;
}

/**
 * Whose health records the signed-in person may open, and whose come first: a member's own, else the member asked
 * for in the address, else the trainer's first. GET /portal picks the first one by the same rule.
 */
export function portalMembers(
  portal: Portal | null,
  requestedMemberId: string | null,
): { members: MemberChoice[]; firstMemberId: string } {
  if (portal?.member) {
    const { id, memberCode, firstName, lastName } = portal.member.member;
    return { members: [{ id, memberCode, displayName: `${firstName} ${lastName}` }], firstMemberId: id };
  }
  const members = portal?.trainer?.assignedMembers ?? [];
  const first = members.find((member) => member.id === requestedMemberId) ?? members[0];
  return { members, firstMemberId: first?.id ?? "" };
}
