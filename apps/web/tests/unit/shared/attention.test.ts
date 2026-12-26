import { describe, expect, it } from "vitest";
import type { AlertLine } from "@/shared/api/alerts";
import { attentionLines, type DeskCounts } from "@/shared/api/attention";

const desk: DeskCounts = {
  currency: "INR",
  openInvoices: 2,
  outstandingMinor: 280000,
  renewalsDue: 3,
  followUpsDue: 1,
  overdueMaintenance: 1,
};
const line = (kind: AlertLine["kind"], tone: AlertLine["tone"]) =>
  ({ kind, tone, title: kind, detail: "", href: "/x" }) as AlertLine;
const ids = (input: Partial<Parameters<typeof attentionLines>[0]>) =>
  attentionLines({ ownerLines: null, showsDues: true, desk, formatMoney: (minor) => `₹${minor / 100}`, ...input }).map(
    (item) => item.id,
  );

describe("what needs attention", () => {
  it("gives the desk its counters, the most serious first", () => {
    expect(ids({})).toEqual(["maintenance", "unpaid", "renewals", "leads"]);
    expect(ids({ desk: null })).toEqual([]);
  });

  it("never counts one problem twice for an owner", () => {
    // Overdue dues and plan endings already have an owner alert.
    expect(ids({ ownerLines: [line("dues", "danger"), line("planExpiries", "warning")] })).toEqual([
      "dues",
      "maintenance",
      "planExpiries",
      "leads",
    ]);
  });

  it("respects a switched-off dues alert, and shows money that is only due later as information", () => {
    expect(ids({ ownerLines: [], showsDues: false })).toEqual(["maintenance", "leads"]);
    const later = attentionLines({ ownerLines: [], showsDues: true, desk, formatMoney: (minor) => `₹${minor / 100}` });
    expect(later.find((item) => item.id === "unpaid")).toMatchObject({
      title: "2 unpaid invoices",
      detail: "₹2800 outstanding, none overdue",
      tone: "info",
    });
  });
});
