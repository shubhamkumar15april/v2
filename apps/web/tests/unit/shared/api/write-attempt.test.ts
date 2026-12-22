// F-20: one Idempotency-Key per write attempt, kept across retries until the server answers.
import { describe, expect, it } from "vitest";
import { withWriteAttempt } from "@/shared/api/write-attempt";

const networkError = () => new TypeError("Failed to fetch");
const rejected = () => Object.assign(new Error("Validation failed"), { status: 422 });

describe("withWriteAttempt", () => {
  it("reuses the key after a network error, then drops it once the write succeeds", async () => {
    const keys: string[] = [];
    await expect(
      withWriteAttempt("POST /members", { a: 1 }, async (key) => {
        keys.push(key);
        throw networkError();
      }),
    ).rejects.toThrow("Failed to fetch");
    await withWriteAttempt("POST /members", { a: 1 }, async (key) => keys.push(key));
    await withWriteAttempt("POST /members", { a: 1 }, async (key) => keys.push(key));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("gives concurrent identical submits the same key", async () => {
    const keys: string[] = [];
    const send = (key: string) => new Promise<void>((resolve) => setTimeout(() => resolve(void keys.push(key)), 5));
    await Promise.all([
      withWriteAttempt("POST /sales", { b: 2 }, send),
      withWriteAttempt("POST /sales", { b: 2 }, send),
    ]);
    expect(keys[0]).toBe(keys[1]);
  });

  it("uses a new key for a different body or after the server rejected the write", async () => {
    const keys: string[] = [];
    await expect(
      withWriteAttempt("POST /payments", { c: 3 }, async (key) => {
        keys.push(key);
        throw rejected();
      }),
    ).rejects.toThrow("Validation failed");
    await withWriteAttempt("POST /payments", { c: 3 }, async (key) => keys.push(key));
    await withWriteAttempt("POST /payments", { c: 4 }, async (key) => keys.push(key));
    expect(new Set(keys).size).toBe(3);
  });
});
