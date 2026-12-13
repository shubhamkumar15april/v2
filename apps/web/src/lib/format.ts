export function formatMoneyMinor(amountMinor: number, currency = "INR"): string {
  const major = amountMinor / 100;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${currency} ${major.toFixed(2)}`;
  }
}

export function addDaysIso(isoDate: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "—";
  const parts = isoDate.split("-").map(Number);
  const year = parts[0]!;
  const month = parts[1]! - 1;
  const day = parts[2]!;
  const dt = new Date(Date.UTC(year, month, day));
  if (Number.isNaN(dt.getTime())) return "—";
  dt.setUTCDate(dt.getUTCDate() + days);
  return Number.isNaN(dt.getTime()) ? "—" : dt.toISOString().slice(0, 10);
}

export function diffDaysIso(laterIso: string, earlierIso: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(laterIso) || !/^\d{4}-\d{2}-\d{2}$/.test(earlierIso)) return 0;
  const [y1 = 2026, m1 = 1, d1 = 1] = laterIso.split("-").map(Number);
  const [y2 = 2026, m2 = 1, d2 = 1] = earlierIso.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t1 - t2) / 86_400_000);
}
