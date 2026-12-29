import { beforeEach, expect, it, vi } from "vitest";

beforeEach(() => vi.resetModules());

const load = async () => ({
  ...(await import("@/modules/media/lib/media-unavailable")),
  ...(await import("@/shared/auth/session-context")),
});

it("does not send the second request when the server has no videos", async () => {
  const { afterFirstAnswer, ApiProblemError } = await load();
  const refusal = new ApiProblemError(404, {
    type: "not-found",
    title: "Not found",
    status: 404,
    detail: "",
    traceId: "t",
  });
  const second = vi.fn(async () => ["b"]);
  const first = afterFirstAnswer(() => Promise.reject(refusal));
  const waiting = afterFirstAnswer(second);
  await expect(first).rejects.toBe(refusal);
  await expect(waiting).rejects.toBe(refusal);
  expect(second).not.toHaveBeenCalled();
});

it("sends both when the server has videos, or the first request failed for another reason", async () => {
  for (const first of [() => Promise.resolve(["a"]), () => Promise.reject(new Error("offline"))]) {
    vi.resetModules();
    const { afterFirstAnswer } = await load();
    const asked = afterFirstAnswer(first).catch(() => null);
    expect(await afterFirstAnswer(async () => ["b"])).toEqual(["b"]);
    await asked;
  }
});
