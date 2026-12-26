import { describe, expect, it } from "vitest";
import { describeSendingHours, sendingHours } from "@/modules/integrations/lib/sending-hours";

describe("sending hours", () => {
  it("means any time unless both times are stored", () => {
    for (const config of [undefined, {}, { sendFrom: null, sendTo: null }, { sendFrom: "09:00" }])
      expect(sendingHours(config)).toBeNull();
    expect(describeSendingHours(null)).toBe("at any time of day");
  });

  it("reads the stored times out in words", () => {
    expect(describeSendingHours(sendingHours({ sendFrom: "09:00", sendTo: "21:30" }))).toBe(
      "between 9:00 am and 9:30 pm",
    );
    expect(describeSendingHours({ from: "12:05", to: "00:00" })).toBe("between 12:05 pm and 12:00 am");
  });
});
