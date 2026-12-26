import { describe, expect, it } from "vitest";
import { encode } from "uqr";
import { buildUpiIntent, UPI_NOTE_MAX, upiAmount, upiUnavailableReason } from "@/modules/billing/lib/upi";
import { qrSvg } from "@/modules/billing/lib/qr-svg";
import { isUpiVpa } from "@/shared/lib/upi-vpa";

const payee = { vpa: "forgegym@okaxis", payeeName: "Forge Gym & Spa" };

describe("upiAmount", () => {
  it.each([
    [149900, "1499.00"],
    [149950, "1499.50"],
    [1, "0.01"],
    [100, "1.00"],
    [9_007_199_254_740_900, "90071992547409.00"],
  ])("formats %i paise as %s rupees with integer arithmetic", (minor, expected) => {
    expect(upiAmount(minor)).toBe(expected);
  });
});

describe("buildUpiIntent", () => {
  it("builds the NPCI upi://pay link with payee, exact amount, INR and the invoice number", () => {
    expect(buildUpiIntent(payee, { amountMinor: 149950, currency: "INR", note: "INV-2026-000012" })).toBe(
      "upi://pay?pa=forgegym@okaxis&pn=Forge%20Gym%20%26%20Spa&am=1499.50&cu=INR&tn=INV-2026-000012",
    );
  });

  it("leaves tn out without a note, and falls back to the UPI ID when the payee name is blank", () => {
    expect(buildUpiIntent({ vpa: "forgegym@okaxis", payeeName: " " }, { amountMinor: 50000, currency: "inr" })).toBe(
      "upi://pay?pa=forgegym@okaxis&pn=forgegym@okaxis&am=500.00&cu=INR",
    );
  });

  it("truncates the note to what payment apps accept", () => {
    const intent = buildUpiIntent(payee, { amountMinor: 100, currency: "INR", note: "x".repeat(80) });
    expect(new URL(intent.replace("upi://", "https://")).searchParams.get("tn")).toHaveLength(UPI_NOTE_MAX);
  });

  it("throws rather than build a link that cannot be paid", () => {
    expect(() => buildUpiIntent({ vpa: "", payeeName: "x" }, { amountMinor: 100, currency: "INR" })).toThrow();
    expect(() => buildUpiIntent(payee, { amountMinor: 100, currency: "USD" })).toThrow();
    expect(() => buildUpiIntent(payee, { amountMinor: 0, currency: "INR" })).toThrow();
  });
});

describe("upiUnavailableReason", () => {
  it("names why no QR can be shown", () => {
    expect(upiUnavailableReason(null, { amountMinor: 100, currency: "INR" })).toBe("no-vpa");
    expect(upiUnavailableReason({ vpa: "not a vpa" }, { amountMinor: 100, currency: "INR" })).toBe("no-vpa");
    expect(upiUnavailableReason(payee, { amountMinor: 100, currency: "USD" })).toBe("currency");
    expect(upiUnavailableReason(payee, { amountMinor: -5, currency: "INR" })).toBe("amount");
    expect(upiUnavailableReason(payee, { amountMinor: Number.NaN, currency: "INR" })).toBe("amount");
    expect(upiUnavailableReason(payee, { amountMinor: 10.5, currency: "INR" })).toBe("amount");
    expect(upiUnavailableReason(payee, { amountMinor: 100, currency: "INR" })).toBeNull();
  });
});

describe("isUpiVpa", () => {
  it("matches the server rule", () => {
    expect(isUpiVpa("9876543210@ybl")).toBe(true);
    expect(isUpiVpa(" forge.gym_1@okhdfcbank ")).toBe(true);
    expect(isUpiVpa("forge@1bank")).toBe(false);
    expect(isUpiVpa("forge")).toBe(false);
  });
});

describe("qrSvg", () => {
  it("draws one square per dark module of the encoded QR, quiet zone included", () => {
    const text = "upi://pay?pa=forgegym@okaxis&pn=Forge&am=1.00&cu=INR";
    const { size, path } = qrSvg(text);
    const reference = encode(text, { ecc: "M", border: 4 });
    expect(size).toBe(reference.size);
    const dark = reference.data.flat().filter(Boolean).length;
    expect(path.match(/M\d+ \d+h1v1h-1z/g)).toHaveLength(dark);
    // The 4-module quiet zone stays light.
    expect(path).not.toMatch(/(^|z)M[0-3] /);
  });
});
