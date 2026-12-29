import { describe, expect, it } from "vitest";
import { paymentCallbackUrl } from "@/modules/integrations/api/providers";

describe("paymentCallbackUrl", () => {
  it("is the branch's webhook at the public address", () => {
    expect(paymentCallbackUrl("https://gym.example.com", "br 1")).toBe(
      "https://gym.example.com/api/v1/webhooks/payments/br%201",
    );
  });

  it.each([
    "http://localhost:3000",
    "https://localhost",
    "http://127.0.0.1:3000",
    "https://192.168.1.5",
    "http://gym.example.com",
  ])("offers nothing at %s, which Razorpay cannot reach safely", (origin) =>
    expect(paymentCallbackUrl(origin, "br_1")).toBeNull(),
  );
});
