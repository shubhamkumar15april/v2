// An erased member's sign-in identity goes even when the sign-in service was down at that moment.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { deleteUser } = vi.hoisted(() => ({
  deleteUser: vi.fn<(id: string) => Promise<{ error: { status: number } | null }>>(),
}));
vi.mock("@/server/platform/supabase-auth", () => ({ authAdmin: () => ({ deleteUser }) }));

import { eraseMemberIdentities, finishIdentityErasures } from "@/server/services/auth-erasure";

let tasks: { auth_user_id: string; member_id: string }[];
const db = {
  rows: vi.fn(async (text: string, values: unknown[] = []) => {
    if (text.startsWith("DELETE")) tasks = tasks.filter((task) => task.auth_user_id !== values[0]);
    return text.startsWith("DELETE") ? [] : [...tasks];
  }),
};
const context = { db } as never;

describe("identity erasure", () => {
  beforeEach(() => {
    deleteUser.mockReset().mockResolvedValue({ error: null });
    tasks = [
      { auth_user_id: "a", member_id: "mem_1" },
      { auth_user_id: "b", member_id: "mem_2" },
    ];
  });

  it("keeps the task when the service refuses, and says so", async () => {
    deleteUser.mockResolvedValueOnce({ error: { status: 500 } });
    await expect(eraseMemberIdentities(context, "mem_1", "Retry.")).rejects.toMatchObject({
      status: 503,
      code: "auth-unavailable",
      message: "Retry.",
    });
    expect(tasks).toHaveLength(2);
    expect(await finishIdentityErasures(context)).toBe(2);
    expect(tasks).toEqual([]);
  });

  it("counts an identity that is already gone as done", async () => {
    deleteUser.mockResolvedValue({ error: { status: 404 } });
    expect(await finishIdentityErasures(context)).toBe(2);
  });

  it("stops at the first refusal instead of asking a broken service again and again", async () => {
    deleteUser.mockResolvedValue({ error: { status: 503 } });
    await expect(finishIdentityErasures(context)).rejects.toMatchObject({ code: "auth-unavailable" });
    expect(deleteUser).toHaveBeenCalledTimes(1);
  });
});
