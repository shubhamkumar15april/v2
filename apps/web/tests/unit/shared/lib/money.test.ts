import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatMoneyMinor } from "@/shared/lib/format";
import {
  currencyDigits,
  isMajorAmount,
  majorAmountRule,
  majorToMinor,
  minorToMajor,
  minorToMajorInput,
  minorUnitStep,
} from "@/shared/lib/money";

describe("money helpers (AR-03)", () => {
  it("reads the minor-unit exponent from the currency", () => {
    expect(currencyDigits("INR")).toBe(2);
    expect(currencyDigits("usd")).toBe(2);
    expect(currencyDigits("JPY")).toBe(0);
    expect(currencyDigits("KWD")).toBe(3);
    expect(currencyDigits("not-a-code")).toBe(2);
    expect(currencyDigits()).toBe(2);
  });

  it("converts typed major units to integer minor units", () => {
    expect(majorToMinor("1999.50")).toBe(199950);
    expect(majorToMinor("0.1")).toBe(10);
    expect(majorToMinor("19.99", "INR")).toBe(1999);
    expect(majorToMinor("1.15", "INR")).toBe(115); // 1.15 * 100 is 114.999… in binary floating point
    expect(majorToMinor(12.5)).toBe(1250);
    expect(majorToMinor("1500", "JPY")).toBe(1500);
    expect(majorToMinor("1.234", "KWD")).toBe(1234);
    expect(majorToMinor("")).toBe(0);
    expect(majorToMinor("  ")).toBe(0);
    expect(Number.isNaN(majorToMinor("abc"))).toBe(true);
  });

  it("formats minor units back into a form value", () => {
    expect(minorToMajorInput(150000)).toBe("1500");
    expect(minorToMajorInput(199950)).toBe("1999.50");
    expect(minorToMajorInput(1500, "JPY")).toBe("1500");
    expect(minorToMajorInput(1234, "KWD")).toBe("1.234");
    expect(minorToMajorInput(1000, "KWD")).toBe("1");
    expect(minorToMajor(1234, "KWD")).toBe(1.234);
    for (const minor of [0, 1, 99, 1999, 199950, 123456789]) {
      expect(majorToMinor(minorToMajorInput(minor))).toBe(minor);
    }
  });

  it("formats display amounts in the currency's own exponent", () => {
    expect(formatMoneyMinor(199950, "INR")).toBe("₹1,999.50");
    expect(formatMoneyMinor(1500, "JPY")).not.toContain(".");
    expect(formatMoneyMinor(1500, "JPY")).toContain("1,500");
    expect(formatMoneyMinor(1234, "KWD")).toContain("1.234");
  });

  // P-2: every ISO currency stays allowed; inputs accept exactly the decimals the currency has.
  it("sizes money inputs and their validation to the currency", () => {
    expect([minorUnitStep("INR"), minorUnitStep("JPY"), minorUnitStep("KWD")]).toEqual(["0.01", "1", "0.001"]);
    expect(isMajorAmount("1999.50", "INR")).toBe(true);
    expect(isMajorAmount("1999.505", "INR")).toBe(false);
    expect(isMajorAmount("1500", "JPY")).toBe(true);
    expect(isMajorAmount("1500.5", "JPY")).toBe(false);
    expect(isMajorAmount("1.125", "KWD")).toBe(true);
    expect(isMajorAmount("-1", "INR")).toBe(false);
    expect(majorAmountRule("INR")).toBe("a number with at most two decimals");
    expect(majorAmountRule("JPY")).toBe("a whole number");
    expect(majorAmountRule("KWD")).toBe("a number with at most three decimals");
  });

  it("no screen hard-codes a two-decimal step on a money input", () => {
    const root = join(process.cwd(), "src", "modules");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx$/.test(name) && /(step|min)="0\.01"/.test(readFileSync(path, "utf8"))) offenders.push(path);
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });

  it("no screen converts money with a hard-coded factor of 100", () => {
    const root = join(process.cwd(), "src", "modules");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name)) {
          const text = readFileSync(path, "utf8");
          if (/Number\([^)]*\)\s*\*\s*100\b|Minor[^\n]*\/\s*100\)\.toFixed/.test(text)) offenders.push(path);
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
