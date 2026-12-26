interface PricedVersion {
  priceMinor: number;
  currency: string;
  durationDays: number;
  freezeAllowed: boolean;
}

/** What 30 days of the plan cost, or null when the plan is about a month long and the price already says it. */
export function monthlyEquivalent(version: Pick<PricedVersion, "priceMinor" | "durationDays">): number | null {
  if (version.durationDays <= 31) return null;
  return Math.round((version.priceMinor * 30) / version.durationDays);
}

/** The strip above the plans, counted from the plans on sale. */
export function planFigures(plans: readonly { active: boolean; current: PricedVersion | undefined }[]) {
  const onSale = plans.filter((p) => p.active);
  const versions = onSale.flatMap((p) => (p.current ? [p.current] : []));
  const lowest = versions
    .map((v) => ({ minor: monthlyEquivalent(v) ?? v.priceMinor, currency: v.currency, days: v.durationDays }))
    // A pass shorter than four weeks is not a 30-day price.
    .filter((v) => v.days >= 28)
    .sort((a, b) => a.minor - b.minor)[0];
  return {
    onSale: onSale.length,
    lowest: lowest ?? null,
    longestDays: versions.length > 0 ? Math.max(...versions.map((v) => v.durationDays)) : null,
    freezable: versions.filter((v) => v.freezeAllowed).length,
  };
}
