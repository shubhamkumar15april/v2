"use client";

import { useCan } from "../../auth/access";
import { useEffect, useState } from "react";
import { useDemoStore } from "@/demo/demo-store";
import { searchMembers } from "../../api/member-search";
import { useApiRead } from "../../api/use-api-read";
import { isDemoMode } from "../../config/mode";

const LIMIT = 5;
const PAUSE_MS = 250;

export interface MemberMatch {
  id: string;
  name: string;
  /** The code, and the phone for roles that may see it. */
  detail: string;
}

/**
 * The first members that match what is typed in the search dialog, from the member list's own search. It asks once
 * typing pauses and from two letters on; `enabled` is false for roles without the member list.
 */
export function useMemberMatches(typed: string, { enabled }: { enabled: boolean }) {
  const demo = isDemoMode();
  const query = typed.trim();
  const [settled, setSettled] = useState("");
  const { state } = useDemoStore();
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const seesPhone = useCan()("members.read_all");
  const wanted = enabled && query.length >= 2;
  const asked = wanted && !demo && settled.length >= 2 ? settled : null;
  const read = useApiRead(
    asked === null ? null : `search-members:${asked}`,
    (apiFetch) => searchMembers(apiFetch, asked!, LIMIT),
    "Members could not be searched.",
    { keepPrevious: true },
  );

  if (!wanted) return { members: [], searching: false };
  if (demo) {
    const needle = query.toLowerCase();
    const showPhone = seesPhone;
    const members: MemberMatch[] = state.members
      .filter((m) => m.status !== "anonymized")
      .filter((m) =>
        [`${m.firstName} ${m.lastName}`, m.memberCode, showPhone ? m.phone : ""].some((text) =>
          text?.toLowerCase().includes(needle),
        ),
      )
      .slice(0, LIMIT)
      .map((m) => ({
        id: m.id,
        name: `${m.firstName} ${m.lastName}`,
        detail: [m.memberCode, showPhone ? m.phone : null].filter(Boolean).join(", "),
      }));
    return { members, searching: false };
  }
  const searching = settled !== query || read.loading;
  const members: MemberMatch[] = (read.data?.items ?? []).map((m) => ({
    id: m.id,
    name: m.displayName,
    detail: [m.memberCode, m.phone].filter(Boolean).join(", "),
  }));
  return { members, searching };
}
