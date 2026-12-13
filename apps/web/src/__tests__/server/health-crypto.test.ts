// @vitest-environment node
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { openHealth, sealHealth } from "@/server/platform/health-crypto";
// @ts-expect-error - plain .mjs operator script without type declarations
import { openHealthValue, sealHealthValue } from "../../../scripts/encrypt-health-data.mjs";

const record = { branchId: "br_1", memberId: "mem_1", assessmentId: "asm_1" };
const measures = '{"bmi": 22.4, "weightKg": 71.5}';

describe("health-data field encryption (S-02)", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.FORGE_APP_SECRET = randomBytes(32).toString("base64url");
    delete process.env.FORGE_HEALTH_KEY_ID;
    delete process.env.FORGE_HEALTH_KEYS;
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.restoreAllMocks();
  });

  it("stores neither measures nor notes in readable form and round-trips them", () => {
    const stored = sealHealth({ measuresJson: measures, notes: "Knee pain, avoid squats" }, record);
    expect(stored).not.toContain("weightKg");
    expect(stored).not.toContain("Knee");
    expect(Object.keys(JSON.parse(stored))).toEqual(["frg_hd1"]);
    expect(JSON.parse(stored).frg_hd1).toMatch(/^app\.[A-Za-z0-9_-]+$/);
    expect(openHealth(stored, null, record)).toEqual({ measuresJson: measures, notes: "Knee pain, avoid squats" });
  });

  it("uses a fresh nonce per write", () => {
    const one = sealHealth({ measuresJson: measures, notes: null }, record);
    const two = sealHealth({ measuresJson: measures, notes: null }, record);
    expect(one).not.toBe(two);
  });

  it("binds the ciphertext to its row: copied to another member it does not decrypt", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stored = sealHealth({ measuresJson: measures, notes: "private" }, record);
    const elsewhere = openHealth(stored, null, { ...record, memberId: "mem_2" });
    expect(elsewhere.measuresJson).toBe(stored);
    expect(elsewhere.notes).toBeNull();
    expect(errors).toHaveBeenCalledWith(expect.any(String), { assessmentId: "asm_1" });
    expect(JSON.stringify(errors.mock.calls)).not.toContain("private");
  });

  it("reads rows written before encryption unchanged", () => {
    expect(openHealth(measures, "old note", record)).toEqual({ measuresJson: measures, notes: "old note" });
    expect(openHealth("{}", null, record)).toEqual({ measuresJson: "{}", notes: null });
  });

  it("supports key rotation: new writes use the configured key, old values keep opening", () => {
    const old = sealHealth({ measuresJson: measures, notes: null }, record);
    process.env.FORGE_HEALTH_KEYS = JSON.stringify({ "2027a": randomBytes(32).toString("base64url") });
    process.env.FORGE_HEALTH_KEY_ID = "2027a";
    const rotated = sealHealth({ measuresJson: measures, notes: null }, record);
    expect(JSON.parse(rotated).frg_hd1).toMatch(/^2027a\./);
    expect(openHealth(rotated, null, record).measuresJson).toBe(measures);
    expect(openHealth(old, null, record).measuresJson).toBe(measures);
  });

  it("is derived from, not equal to, the app secret", () => {
    process.env.FORGE_HEALTH_KEYS = JSON.stringify({ raw: process.env.FORGE_APP_SECRET });
    process.env.FORGE_HEALTH_KEY_ID = "raw";
    const withRawSecret = sealHealth({ measuresJson: measures, notes: null }, record);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const relabelled = JSON.stringify({ frg_hd1: JSON.parse(withRawSecret).frg_hd1.replace(/^raw\./, "app.") });
    expect(openHealth(relabelled, null, record).measuresJson).toBe(relabelled);
    expect(errors).toHaveBeenCalled();
  });

  it("produces the same format as the backfill script", () => {
    const fromScript = sealHealthValue(measures, "script note", record, process.env) as string;
    expect(openHealth(fromScript, null, record)).toEqual({ measuresJson: measures, notes: "script note" });
  });
});

describe("health-data re-keying (backfill script --rekey)", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("opens values the app wrote and re-seals them under the current key", () => {
    process.env.FORGE_APP_SECRET = randomBytes(32).toString("base64url");
    delete process.env.FORGE_HEALTH_KEY_ID;
    const written = sealHealth({ measuresJson: measures, notes: "n" }, record);
    const opened = openHealthValue(JSON.parse(written).frg_hd1, record, process.env);
    expect(opened).toEqual({ measuresJson: measures, notes: "n" });

    process.env.FORGE_HEALTH_KEYS = JSON.stringify({ ring1: randomBytes(32).toString("base64url") });
    process.env.FORGE_HEALTH_KEY_ID = "ring1";
    const rekeyed = sealHealthValue(opened.measuresJson, opened.notes, record, process.env) as string;
    expect(JSON.parse(rekeyed).frg_hd1).toMatch(/^ring1\./);

    // After re-keying, the app secret can rotate: ring keys do not depend on it.
    process.env.FORGE_APP_SECRET = randomBytes(32).toString("base64url");
    expect(openHealth(rekeyed, null, record)).toEqual({ measuresJson: measures, notes: "n" });
  });
});
